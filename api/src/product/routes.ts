import { clientIp } from '../catalog/client-ip';
import { Feedback } from './feedback';
import { AdminConsole } from './admin';
import type { Delivery } from './delivery';
import { harvest, harvestUpdates, throttle } from '../catalog/rate-limit';
import { Engagement } from './engagement';
import type { Catalog } from '../catalog/service';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { authorizeApi } from '@muse-recipes/auth/middleware';
import type { Guard } from '@muse-recipes/auth/guard';
import { creatorId, type Products } from './service';
import { CatalogError } from '../catalog/model';
import { object, slugOf, versionOf } from '../catalog/service';
import { thumbnailKeys } from '../thumbnail/keys';
/**
 * Adds each live template's tagline and public 400px screenshot thumbnails for the
 * account pages, the same files the public template page shows. Drafts and taken-down
 * templates have no public files: theirs are null and empty.
 */
async function withThumbnails<
  T extends { slug: string; share_url: string | null; current_version: string },
>(catalog: Catalog, result: { templates: T[] }) {
  return {
    templates: await Promise.all(
      result.templates.map(async (t) => {
        const screenshots: { url: string; alt: string }[] = [];
        let tagline: string | null = null;
        if (t.share_url && t.current_version) {
          const version = await catalog.store.version(t.slug, t.current_version);
          tagline = version?.manifest?.tagline ?? null;
          const prefix = version?.assetPrefix ?? `assets/templates/${t.slug}/${t.current_version}`;
          for (const shot of version?.manifest?.assets.screenshots ?? []) {
            const key = shot.sha256 !== null && thumbnailKeys(`${prefix}/${shot.path}`)[0]?.key;
            if (key) screenshots.push({ url: `/${key}`, alt: shot.alt });
          }
        }
        return { ...t, tagline, thumbnail_url: screenshots[0]?.url ?? null, screenshots };
      }),
    ),
  };
}
export async function productRoute(
  event: APIGatewayProxyEventV2,
  deps: {
    guard: () => Guard;
    issuer: string;
    products: Products;
    catalog: Catalog;
    delivery?: Delivery;
  },
) {
  const admin = event.rawPath.startsWith('/api/admin/');
  if (
    admin &&
    !/^\/api\/admin\/(overview|submissions|users(?:\/[^/]+)?|templates|takedown|reports(?:\/resolve)?|feedback(?:\/resolve)?|review(?:\/decision|\/[^/]+\/[^/]+)?)$/.test(
      event.rawPath,
    )
  )
    throw new CatalogError(404, 'not_found', 'Endpoint not found.');
  const path = admin ? event.rawPath.replace('/api/admin', '/api') : event.rawPath,
    method = event.requestContext.http.method;
  const reviewer = path.startsWith('/api/review');
  const principal = await authorizeApi(
    deps.guard(),
    deps.issuer,
    { method, headers: event.headers, cookies: event.cookies },
    {
      scope:
        path === '/api/account/username'
          ? 'recipes:create'
          : path === '/api/engagement/rate'
            ? 'recipes:rate'
            : path === '/api/engagement/use' || path === '/api/engagement/updates'
              ? 'recipes:install'
              : method === 'GET' ||
                  path.startsWith('/api/account') ||
                  path.startsWith('/api/feedback') ||
                  path.startsWith('/api/reports')
                ? 'recipes:read'
                : 'recipes:create',
      role: admin ? 'admin' : reviewer ? 'reviewer' : 'user',
    },
  );
  const service = deps.products;
  const bytes = event.isBase64Encoded
    ? Buffer.from(event.body ?? '', 'base64').toString('utf8')
    : (event.body ?? '{}');
  if (Buffer.byteLength(bytes) > 4.1 * 1024 * 1024)
    throw new CatalogError(413, 'too_large', 'Use a direct S3 upload for large bundles.');
  let input;
  try {
    input = object(JSON.parse(bytes));
  } catch {
    throw new CatalogError(400, 'invalid_json', 'Send a JSON object.');
  }
  const engagement = new Engagement(service, deps.catalog);
  // The admin console's read-only views (admin.ohhana.ai).
  if (admin && method === 'GET' && /^\/api\/(overview|submissions|users)(\/|$)/.test(path)) {
    await throttle(deps.catalog.store, clientIp(event), principal.sub);
    const consoleViews = new AdminConsole(service.store, service.now);
    const query = new URLSearchParams(event.rawQueryString);
    if (path === '/api/overview') return consoleViews.overview(principal);
    if (path === '/api/submissions') return consoleViews.submissionHistory(principal);
    if (path === '/api/users') return consoleViews.users(principal, query.get('query') ?? '');
    return consoleViews.user(principal, path.slice('/api/users/'.length));
  }
  if (admin && path.startsWith('/api/feedback')) {
    await throttle(deps.catalog.store, clientIp(event), principal.sub);
    const feedback = new Feedback(service);
    if (path === '/api/feedback' && method === 'GET') {
      const query = new URLSearchParams(event.rawQueryString);
      if ([...query.keys()].some((key) => key !== 'cursor') || query.getAll('cursor').length > 1)
        throw new CatalogError(400, 'invalid_arguments', 'Use one optional cursor.');
      return feedback.list(principal, query.get('cursor') ?? undefined);
    }
    if (path === '/api/feedback/resolve' && method === 'POST')
      return feedback.resolve(principal, input);
  }
  if (path === '/api/reports' && method === 'GET') return service.reports(principal, admin);
  if (!admin && path === '/api/reports' && method === 'POST')
    return service.report(principal, input);
  if (admin && path === '/api/reports/resolve' && method === 'POST')
    return service.resolveReport(principal, input);
  if (admin && path === '/api/templates' && method === 'GET') return deps.catalog.liveTemplates();
  if (admin && path === '/api/review/moderation/approve' && method === 'POST')
    return service.approveModeration(principal, input);
  if (admin && path === '/api/takedown' && method === 'POST')
    return service.takedown(principal, input);
  if (path.startsWith('/api/engagement/') || path === '/api/my/installs')
    await throttle(
      deps.catalog.store,
      clientIp(event),
      principal.sub,
      path === '/api/engagement/use' || path === '/api/engagement/updates',
    );
  if (path === '/api/engagement/rate' && method === 'POST')
    return engagement.rate(principal, input);
  if (path === '/api/engagement/use' && method === 'POST') {
    await harvest(deps.catalog.store, clientIp(event), principal.sub, {
      slug: input.slug,
    });
    const value = await engagement.use(principal, input);
    return deps.delivery ? deps.delivery.protect(principal, value) : value;
  }
  if (path === '/api/engagement/updates' && method === 'POST') {
    await harvestUpdates(deps.catalog.store, clientIp(event), principal.sub, input);
    return deps.catalog.updates(input);
  }
  if (path === '/api/my/installs' && method === 'GET') return engagement.myInstalls(principal);
  const rating = /^\/api\/engagement\/rating\/([^/]+)$/.exec(path);
  if (rating && method === 'GET') return engagement.ratingState(principal, slugOf(rating[1]));
  if (path === '/api/account' && method === 'GET') {
    const profile = await service.active(principal.sub);
    return {
      user: {
        name: profile.name,
        email: profile.email,
        role: principal.role,
        public_creator_id: creatorId(principal.sub),
        username: profile.username ?? null,
      },
      ...(await withThumbnails(deps.catalog, await service.myTemplates(principal))),
    };
  }
  if (path === '/api/account/username' && method === 'POST')
    return service.claimUsername(principal, input);
  if (path === '/api/account/delete' && method === 'POST') {
    if (input.confirm !== 'DELETE')
      throw new CatalogError(400, 'confirmation', 'Type DELETE to confirm account deletion.');
    return service.deleteAccount(principal);
  }
  if (path === '/api/uploads/presign' && method === 'POST')
    return service.prepare(principal, input);
  if (path === '/api/uploads/complete' && method === 'POST')
    return service.upload(principal, input, input.template_id !== undefined);
  if (path === '/api/my/templates' && method === 'GET')
    return withThumbnails(deps.catalog, await service.myTemplates(principal));
  if (path === '/api/my/templates/submit' && method === 'POST')
    return service.submit(principal, input);
  if (path === '/api/review' && method === 'GET') return service.reviewQueue(principal);
  if (path === '/api/review/decision' && method === 'POST') return service.review(principal, input);
  const detail = /^\/api\/(my\/templates|review)\/([^/]+)\/([^/]+)$/.exec(path);
  if (detail && method === 'GET')
    return deps.delivery
      ? deps.delivery.inspect(principal, slugOf(detail[2]), versionOf(detail[3]), reviewer)
      : service.inspect(principal, slugOf(detail[2]), versionOf(detail[3]), reviewer);
  throw new CatalogError(404, 'not_found', 'Endpoint not found.');
}
