import { revisionPrefix } from '../thumbnail/image-index';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import {
  AuthError,
  bearerToken,
  requireScope,
  type Guard,
  type Principal,
} from '@muse-recipes/auth/guard';
import { COOKIES } from '@muse-recipes/auth/config';
import { parseCookies } from '../../../auth/src/lib/cookies';
import { JWT_TYPES, JwtError, signJwt, verifyJwt } from '../../../auth/src/lib/jwt';
import { Catalog, CatalogError, slugOf, versionOf } from '../catalog/service';
import { harvest, throttle } from '../catalog/rate-limit';
import { Engagement } from './engagement';
import type { Products } from './service';

export const DELIVERY_TTL = 120;
/** A ticket alone grants nothing: an independently verified current session must match its account. */
export class Delivery {
  constructor(
    readonly catalog: Catalog,
    readonly products: Products,
    readonly key: () => Promise<string>,
    readonly issuer: string,
    readonly now = () => Math.floor(Date.now() / 1000),
  ) {}

  private async ticket(p: Principal, slug: string, version: string, file: string) {
    const now = this.now();
    const token = signJwt(
      {
        iss: this.issuer,
        aud: `${this.issuer}/delivery`,
        sub: p.sub,
        slug,
        version,
        file,
        iat: now,
        exp: now + (file.includes('image:') || file.startsWith('screenshot:') ? 900 : DELIVERY_TTL),
      },
      { key: await this.key(), type: JWT_TYPES.delivery },
    );
    return `${this.issuer}/delivery/${token}`;
  }
  async bundle(p: Principal, slug: string, version?: string) {
    const recipe = await this.catalog.get({ slug, ...(version ? { version } : {}) });
    return this.ticket(p, recipe.slug, recipe.version, 'bundle');
  }
  async template(p: Principal, recipe: Awaited<ReturnType<Catalog['get']>>) {
    return {
      ...recipe,
      bundle_url: await this.ticket(p, recipe.slug, recipe.version, 'bundle'),
      delivery_expires_in: DELIVERY_TTL,
      image_delivery_expires_in: 900,
      delivery_authentication:
        'Send the same account’s Bearer authorization, or use its signed-in web session. Never share tokens.',
      screenshots: await Promise.all(
        recipe.screenshots.map(async (shot, i) => ({
          ...shot,
          url: await this.ticket(p, recipe.slug, recipe.version, `screenshot:${i}`),
        })),
      ),
    };
  }
  async images(p: Principal, slug: string, version: string, reviewer = false) {
    return this.products.images(p, slug, version, reviewer, (file) =>
      this.ticket(p, slug, version, `${reviewer ? 'review' : 'owner'}-image:${file}`),
    );
  }
  async inspect(p: Principal, slug: string, version: string, reviewer: boolean) {
    return this.products.inspect(p, slug, version, reviewer, (file) =>
      this.ticket(
        p,
        slug,
        version,
        `${reviewer ? 'review' : 'owner'}${file.endsWith('.webp') ? '-image' : ''}:${file}`,
      ),
    );
  }
  async protect<T>(p: Principal, value: T): Promise<T> {
    if (Array.isArray(value)) return (await Promise.all(value.map((v) => this.protect(p, v)))) as T;
    if (!value || typeof value !== 'object') return value;
    const row = value as Record<string, unknown>;
    if (typeof row.master_prompt === 'string' && typeof row.slug === 'string')
      return (await this.template(p, value as unknown as Awaited<ReturnType<Catalog['get']>>)) as T;
    return Object.fromEntries(
      await Promise.all(Object.entries(row).map(async ([k, v]) => [k, await this.protect(p, v)])),
    ) as T;
  }
  async read(p: Principal, ticket: string, ip: string) {
    let claims;
    try {
      claims = verifyJwt(ticket, {
        key: await this.key(),
        type: JWT_TYPES.delivery,
        issuer: this.issuer,
        audience: `${this.issuer}/delivery`,
        now: this.now(),
      });
    } catch (error) {
      if (error instanceof JwtError)
        throw new CatalogError(
          403,
          'invalid_delivery',
          'This download link expired or is invalid. Request a new link.',
        );
      throw error;
    }
    if (claims.sub !== p.sub)
      throw new CatalogError(403, 'delivery_owner', 'This link belongs to another account.');
    const slug = slugOf(claims.slug),
      version = versionOf(claims.version);
    await throttle(this.catalog.store, ip, p.sub);
    await harvest(
      this.catalog.store,
      ip,
      p.sub,
      { slug, bundle: typeof claims.file === 'string' && /(^|:)bundle$/.test(claims.file) },
      this.now(),
    );
    const row = await this.products.store.get(`TEMPLATE#${slug}`, `VERSION#${version}`);
    let key: string | undefined,
      type = 'application/zip',
      name = `${slug}-${version}.oh`;
    const inspection = typeof claims.file === 'string' && /^(review|owner):/.test(claims.file);
    const imageTicket =
      typeof claims.file === 'string' && /^(review|owner)-image:/.test(claims.file);
    if (imageTicket) {
      const file = String(claims.file).replace(/^(review|owner)-image:/, '');
      const preview = await this.products.images(
        p,
        slug,
        version,
        String(claims.file).startsWith('review-'),
        (path) => Promise.resolve(path),
        true,
      );
      const allowed = [...preview.screenshots, preview.cover, preview.icon].flatMap(
        (i) => i?.variants.map((v) => v.url) ?? [],
      );
      if (row && typeof row.bundleKey === 'string' && allowed.includes(file))
        key = revisionPrefix(row.bundleKey) + file;
    } else if (inspection) {
      const file = String(claims.file).replace(/^(review|owner):/, '');
      // Recheck ownership/reviewer role and review eligibility on every private preview request.
      const preview = await this.products.inspect(
        p,
        slug,
        version,
        String(claims.file).startsWith('review:'),
        (path) => Promise.resolve(path),
      );
      if (typeof row?.bundleKey === 'string') {
        if (file === 'bundle') key = row.bundleKey;
        else if (
          preview.cover?.url === file ||
          preview.icon?.url === file ||
          preview.screenshots.some((shot) => shot.url === file)
        )
          key = `${row.bundleKey.slice(0, -'bundle.oh'.length)}${file}`;
      }
    } else {
      // Public delivery rechecks live status; rejection/takedown invalidates outstanding tickets.
      const recipe = await this.catalog.get({ slug, version });
      if (claims.file === 'bundle')
        key = typeof row?.bundleKey === 'string' ? row.bundleKey : undefined;
      else if (typeof claims.file === 'string' && /^screenshot:\d+$/.test(claims.file))
        key = recipe.screenshots[Number(claims.file.slice(11))]?.url.replace(/^\//, '');
    }
    if (!key) throw new CatalogError(404, 'not_found', 'Download unavailable.');
    if (key.endsWith('.png') || key.endsWith('.webp')) {
      type = key.endsWith('.webp') ? 'image/webp' : 'image/png';
      name = key.split('/').pop()!;
    }
    const bytes = await this.products.assets.read(key);
    if (claims.file === 'bundle')
      await new Engagement(this.products, this.catalog).download(slug, ip, p.sub);
    return {
      bytes,
      headers: {
        'content-type': type,
        'content-disposition': `${type.startsWith('image/') ? 'inline' : 'attachment'}; filename="${name}"`,
        'cache-control': imageTicket ? 'private, max-age=60' : 'private, no-store',
        vary: 'Cookie, Authorization',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      },
    };
  }
}

/** Web cookies have API audience; MCP clients keep their MCP bearer audience. */
export async function deliveryPrincipal(
  guard: Guard,
  event: APIGatewayProxyEventV2,
): Promise<Principal> {
  const authorization = event.headers.authorization ?? event.headers.Authorization;
  let principal: Principal;
  if (authorization !== undefined) {
    const token = bearerToken(authorization);
    try {
      principal = await guard.verifyCurrent(token, 'mcp');
    } catch (error) {
      if (!(error instanceof AuthError)) throw error;
      principal = await guard.verifyCurrent(token, 'api');
    }
  } else {
    const cookies = parseCookies(
      (event.cookies ?? [event.headers.cookie ?? '']).flatMap((value) => value.split(';')),
    );
    principal = await guard.verifyCurrent(cookies[COOKIES.access], 'api');
  }
  requireScope(principal, 'recipes:install');
  return principal;
}
