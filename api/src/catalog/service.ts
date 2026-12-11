import { publicImageFields, type ImageIndex } from '../thumbnail/image-index';
import { briefOf } from '../../../web/site/about';
import { discoveryView } from './preview';
import { iconKey, thumbnailKeys } from '../thumbnail/keys';
import { createHash } from 'node:crypto';
import { COMMUNITY_LICENSE } from '@muse-recipes/template-spec/types';
import { creatorId } from '../product/service';
import {
  CatalogError,
  isListed,
  isLive,
  shareUrl,
  visibility,
  type CatalogStore,
  type Metadata,
} from './model';

export { CatalogError } from './model';
export type { CatalogStore } from './model';
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SEMVER = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
const invalid = () => new CatalogError(400, 'invalid_arguments', 'Invalid catalog arguments.');
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  return value as Record<string, unknown>;
}
function fields(value: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(value).some((key) => !allowed.includes(key))) throw invalid();
}
export function slugOf(value: unknown): string {
  if (typeof value !== 'string') throw invalid();
  const slug = value.replace(/^template:/, '');
  if (slug.length > 100 || !SLUG.test(slug)) throw invalid();
  return slug;
}
export function versionOf(value: unknown): string {
  if (typeof value !== 'string' || !SEMVER.test(value)) throw invalid();
  return value;
}
export function compareVersions(a: string, b: string): number {
  const left = versionOf(a).split('.').map(Number);
  const right = versionOf(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0);
    if (difference) return difference;
  }
  return 0;
}
const score = (m: Metadata, mean: number) => (5 * mean + m.ratingSum) / (5 + m.ratingCount);
/** Where an approved version's icon is public, if it has one that was stored. */
export function iconUrl(
  prefix: string,
  icon: { path: string; sha256: string | null } | undefined,
): string | null {
  const key = icon && icon.sha256 !== null ? iconKey(`${prefix}/${icon.path}`) : undefined;
  return key ? `/${key}` : null;
}
function summary(m: Metadata, mean: number) {
  return {
    id: m.id,
    slug: m.slug,
    short_id: m.shortId,
    share_url: m.shortId ? shareUrl(m.shortId) : undefined,
    title: m.title,
    description: m.description,
    category: m.category,
    tags: m.tags,
    author: {
      display_name: m.author.display_name,
      ...(m.author.username
        ? { handle: m.author.username }
        : m.ownerSub
          ? { handle: creatorId(m.ownerSub) }
          : {}),
    },
    recipe_number: m.recipeNumber,
    version: m.currentVersion,
    updated_at: m.updatedAt,
    installs: m.installCount,
    downloads: m.downloadCount ?? null,
    rating: {
      count: m.ratingCount,
      average: m.ratingCount >= 3 ? Math.round(score(m, mean) * 10) / 10 : null,
      ...(m.ratingCount >= 10 &&
      m.ratingDistribution &&
      Object.values(m.ratingDistribution).reduce((a, b) => a + b, 0) === m.ratingCount
        ? { distribution: m.ratingDistribution }
        : {}),
    },
  };
}
export interface ListOptions {
  query?: string;
  category?: string;
  tags?: string[];
  sort: 'popular' | 'newest' | 'rating' | 'updated';
  limit: number;
  cursor?: string;
}
export function listOptions(input: unknown): ListOptions {
  const args = object(input);
  fields(args, ['query', 'category', 'tags', 'sort', 'limit', 'cursor']);
  for (const key of ['query', 'category', 'cursor']) {
    if (
      args[key] !== undefined &&
      (typeof args[key] !== 'string' || args[key].length > (key === 'cursor' ? 512 : 100))
    )
      throw invalid();
  }
  if (
    args.tags !== undefined &&
    (!Array.isArray(args.tags) ||
      args.tags.length > 8 ||
      !args.tags.every((tag) => typeof tag === 'string' && /^[a-z0-9-]{1,40}$/.test(tag)))
  )
    throw invalid();
  if (
    args.sort !== undefined &&
    (typeof args.sort !== 'string' ||
      !['popular', 'newest', 'rating', 'updated'].includes(args.sort))
  )
    throw invalid();
  const limit = args.limit ?? 20;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 50)
    throw invalid();
  return { ...args, sort: args.sort ?? 'popular', limit } as ListOptions;
}
function matches(m: Metadata, opts: ListOptions) {
  return (
    isListed(m) &&
    (!opts.category || m.category === opts.category) &&
    (!opts.tags || opts.tags.every((tag) => m.tags.includes(tag))) &&
    (!opts.query ||
      `${m.title} ${m.description} ${m.tags.join(' ')}`
        .toLowerCase()
        .includes(opts.query.toLowerCase()))
  );
}
export class Catalog {
  constructor(
    readonly store: CatalogStore,
    readonly imageIndex?: (prefix: string) => Promise<ImageIndex | undefined>,
  ) {}

  async publicMetadata() {
    const indexed = await this.store.published();
    const rows: Metadata[] = [];
    for (let i = 0; i < indexed.length; i += 20) {
      const batch = await Promise.all(
        indexed.slice(i, i + 20).map((r) => this.store.metadata(r.slug)),
      );
      for (const row of batch) if (row && isListed(row)) rows.push(row);
    }
    return rows;
  }
  /** Admin only: every live template, listed or unlisted, so either can be taken down. */
  async liveTemplates() {
    const indexed = [
      ...(await this.store.published()),
      ...(await this.store.published('unlisted')),
    ];
    const rows = await Promise.all(indexed.map((r) => this.store.metadata(r.slug)));
    return {
      templates: rows
        .filter((m): m is Metadata => !!m && isLive(m))
        .sort((a, b) => a.title.localeCompare(b.title) || a.slug.localeCompare(b.slug))
        .map((m) => ({
          slug: m.slug,
          short_id: m.shortId,
          share_url: m.shortId ? shareUrl(m.shortId) : undefined,
          title: m.title,
          version: m.currentVersion,
          visibility: visibility(m),
        })),
      next_cursor: null,
    };
  }
  private mean(rows: Metadata[]) {
    const n = rows.reduce((sum, row) => sum + row.ratingCount, 0);
    return n ? rows.reduce((sum, row) => sum + row.ratingSum, 0) / n : 3;
  }
  async list(input: unknown) {
    const opts = listOptions(input);
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify([
          opts.query ?? '',
          opts.category ?? '',
          opts.tags ?? [],
          opts.sort,
          opts.limit,
        ]),
      )
      .digest('hex');
    let offset = 0;
    if (opts.cursor) {
      try {
        const cursor = object(JSON.parse(Buffer.from(opts.cursor, 'base64url').toString('utf8')));
        if (
          cursor.fingerprint !== fingerprint ||
          !Number.isInteger(cursor.offset) ||
          Number(cursor.offset) < 0 ||
          Number(cursor.offset) > 2000
        )
          throw invalid();
        offset = Number(cursor.offset);
      } catch {
        throw invalid();
      }
    }
    const all = await this.publicMetadata(),
      mean = this.mean(all);
    const rows = all.filter((m) => matches(m, opts));
    rows.sort((a, b) => {
      const order =
        opts.sort === 'popular'
          ? b.installCount - a.installCount
          : opts.sort === 'rating'
            ? score(b, mean) - score(a, mean)
            : opts.sort === 'updated'
              ? b.updatedAt.localeCompare(a.updatedAt)
              : b.createdAt.localeCompare(a.createdAt);
      return order || a.slug.localeCompare(b.slug);
    });
    const templates: (ReturnType<typeof summary> & {
      thumbnail_url?: string | null;
      cover_url?: string | null;
      icon_url?: string | null;
      image_status?: string;
    })[] = [];
    while (offset < rows.length && templates.length < opts.limit) {
      const batch = rows.slice(offset, offset + opts.limit - templates.length);
      offset += batch.length;
      // GSI propagation is asynchronous. Re-read each result before exposing it.
      const fresh = await Promise.all(batch.map((row) => this.store.metadata(row.slug)));
      const allowed = fresh.filter((row): row is Metadata => !!row && matches(row, opts));
      templates.push(
        ...(await Promise.all(
          allowed.map(async (row) => {
            const item = summary(row, mean);
            if (!this.imageIndex) return item;
            const prefix = this.store.imagePrefix
              ? await this.store.imagePrefix(row.slug, row.currentVersion)
              : (await this.store.version(row.slug, row.currentVersion))?.assetPrefix;
            const images = publicImageFields(
              prefix ?? '',
              prefix ? await this.imageIndex(prefix) : undefined,
            );
            return {
              ...item,
              thumbnail_url: images.thumbnail_url,
              cover_url: images.cover_url,
              icon_url: images.icon_url,
              image_status: images.image_status,
            };
          }),
        )),
      );
    }
    return {
      templates,
      next_cursor:
        offset < rows.length
          ? Buffer.from(JSON.stringify({ offset, fingerprint })).toString('base64url')
          : null,
    };
  }

  async get(input: unknown) {
    const args = object(input);
    fields(args, ['slug', 'id', 'version']);
    if ((args.slug === undefined) === (args.id === undefined)) throw invalid();
    const slug = slugOf(args.slug ?? args.id);
    const m = await this.store.metadata(slug);
    if (!m || !['published', 'deprecated', 'removed'].includes(m.status))
      throw new CatalogError(404, 'not_found', 'Template not found.');
    if (m.status === 'removed')
      throw new CatalogError(410, 'removed', 'Template is no longer available.');
    const requested = args.version === undefined ? m.currentVersion : versionOf(args.version);
    const record = await this.store.version(slug, requested);
    if (!record || record.status !== 'published')
      throw new CatalogError(404, 'not_found', 'Template version not found.');
    const manifest = record.manifest;
    return {
      ...summary(m, this.mean(await this.publicMetadata())),
      version: record.version,
      latest_version: m.currentVersion,
      status: m.status,
      // Unlisted templates open by direct link only; never index or list them.
      listed: isListed(m),
      master_prompt: record.masterPrompt,
      spec: manifest.spec,
      slots: manifest.slots,
      // The optional brief; older bundles have none and pages fall back.
      brief: briefOf(manifest),
      thumbnail_url: null as string | null,
      cover_url: null as string | null,
      image_status: 'pending',
      // The public, resized copy of this approved version's icon; null for a template without one.
      icon_url: iconUrl(
        record.assetPrefix ?? `assets/templates/${slug}/${record.version}`,
        manifest.assets.icon,
      ),
      screenshots: manifest.assets.screenshots
        .filter((asset) => asset.sha256 !== null)
        .map(
          (
            asset,
          ): {
            url: string;
            alt: string;
            caption: string;
            width: number | null;
            height: number | null;
            thumbnail_url?: string;
          } => ({
            url: `/${record.assetPrefix ?? `assets/templates/${slug}/${record.version}`}/${asset.path}`,
            thumbnail_url: thumbnailKeys(
              `${record.assetPrefix ?? `assets/templates/${slug}/${record.version}`}/${asset.path}`,
            )[0]?.key
              ? `/${thumbnailKeys(`${record.assetPrefix ?? `assets/templates/${slug}/${record.version}`}/${asset.path}`)[0]!.key}`
              : undefined,
            alt: asset.alt,
            caption: asset.caption,
            width: asset.width,
            height: asset.height,
          }),
        ),
      changelog: manifest.changelog,
      compatibility: manifest.compatibility,
      template_format_version: manifest.template_format_version,
      ambiguities: manifest.ambiguities ?? [],
      verification: manifest.verification,
      license: manifest.license ?? COMMUNITY_LICENSE,
      ...(this.imageIndex
        ? publicImageFields(
            record.assetPrefix ?? `assets/templates/${slug}/${record.version}`,
            await this.imageIndex(
              record.assetPrefix ?? `assets/templates/${slug}/${record.version}`,
            ),
          )
        : {}),
    };
  }

  async preview(input: unknown) {
    return discoveryView(await this.get(input));
  }

  async whoami(sub: string) {
    const profile = await this.store.profile(sub);
    if (!profile || profile.deletedAt)
      throw new CatalogError(401, 'invalid_token', 'Account unavailable.');
    return {
      id: profile.sub,
      username: profile.username ?? null,
      profile_url: profile.username ? `/@${profile.username}` : null,
      display_name: profile.name,
      email: profile.email,
      avatar: profile.picture ?? null,
      created_at: profile.createdAt,
    };
  }

  async updates(input: unknown) {
    const args = object(input);
    fields(args, ['installed']);
    if (!Array.isArray(args.installed) || args.installed.length > 50) throw invalid();
    const installed = args.installed.map((entry: unknown) => {
      const item = object(entry);
      fields(item, ['template_id', 'version']);
      return { template_id: slugOf(item.template_id), version: versionOf(item.version) };
    });
    return {
      updates: await Promise.all(
        installed.map(async (item) => {
          const m = await this.store.metadata(item.template_id);
          const base = {
            template_id: `template:${item.template_id}`,
            installed_version: item.version,
          };
          if (!m || !['published', 'deprecated'].includes(m.status))
            return { ...base, status: 'unavailable' };
          if (m.status === 'deprecated')
            return { ...base, status: 'deprecated', latest_version: m.currentVersion };
          const delta = compareVersions(m.currentVersion, item.version);
          if (delta <= 0)
            return {
              ...base,
              status: delta === 0 ? 'up_to_date' : 'ahead',
              latest_version: m.currentVersion,
            };
          const current = await this.store.version(m.slug, m.currentVersion);
          if (!current || current.status !== 'published') return { ...base, status: 'unavailable' };
          const from = item.version.split('.'),
            to = m.currentVersion.split('.');
          return {
            ...base,
            status: 'update_available',
            latest_version: m.currentVersion,
            class: from[0] !== to[0] ? 'major' : from[1] !== to[1] ? 'minor' : 'patch',
            changelog: current.manifest.changelog.filter(
              (change) =>
                compareVersions(change.version, item.version) > 0 &&
                compareVersions(change.version, m.currentVersion) <= 0,
            ),
          };
        }),
      ),
    };
  }
}
