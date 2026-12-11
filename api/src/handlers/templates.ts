import { clientIp } from '../catalog/client-ip';
import { SHORT_ID } from '../catalog/short-id';
import { discoveryView } from '../catalog/preview';
import { Delivery } from '../product/delivery';
import { runtimeSigningKey } from '@muse-recipes/auth/runtime';
import { skillHttp } from '../skill';
import { Engagement } from '../product/engagement';
import {
  pageAssets,
  recipePage,
  marketplacePage,
  creatorPage,
  notFoundPage,
} from '../product/pages';
import { runtimeProducts } from '../product/runtime';
import { productRoute } from '../product/routes';
import { ValidationError, type Products } from '../product/service';
import type { APIGatewayProxyEventV2, Context } from 'aws-lambda';
import { AuthError, wwwAuthenticate } from '@muse-recipes/auth/guard';
import { authorizeApi } from '@muse-recipes/auth/middleware';
import { runtimeGuard } from '@muse-recipes/auth/runtime';
import type { Guard } from '@muse-recipes/auth/guard';
import { Catalog, CatalogError } from '../catalog/service';
import { runtimeCatalog } from '../catalog/runtime';
import { RateLimitError, throttle, harvest, harvestUpdates } from '../catalog/rate-limit';
import { errorClass, json } from '../lib/response';

interface Deps {
  catalog: Catalog;
  delivery?: Delivery;
  products?: Products;
  pageAssets?: () => Promise<string>;
  guard: () => Guard;
  issuer: string;
  log: (entry: Record<string, unknown>) => void;
}
const htmlPage = (statusCode: number, body: string) => ({
  statusCode,
  headers: {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
  } as Record<string, string>,
  body,
});

export function createApiHandler(deps: Deps) {
  const publicPrincipal = async (event: APIGatewayProxyEventV2) => {
    const headers = Object.fromEntries(
      Object.entries(event.headers).map(([k, v]) => [k.toLowerCase(), v]),
    );
    if (!headers.authorization && !event.cookies?.length && !headers.cookie) return undefined;
    try {
      return await authorizeApi(deps.guard(), deps.issuer, {
        method: 'GET',
        headers,
        cookies: event.cookies,
      });
    } catch (error) {
      if (!headers.authorization && error instanceof AuthError) return undefined;
      throw error;
    }
  };
  const installer = async (event: APIGatewayProxyEventV2) => {
    if (
      !event.headers.authorization &&
      !event.headers.Authorization &&
      !event.cookies?.length &&
      !event.headers.cookie
    ) {
      await throttle(deps.catalog.store, clientIp(event), undefined);
      throw new AuthError('missing_token');
    }
    return authorizeApi(
      deps.guard(),
      deps.issuer,
      { method: event.requestContext.http.method, headers: event.headers, cookies: event.cookies },
      { scope: 'recipes:install', role: 'user' },
    );
  };
  const handle = async (event: APIGatewayProxyEventV2, context: Context) => {
    let status = 500;
    let errorName: string | undefined;
    const started = Date.now();
    try {
      const path = event.rawPath;
      if (path === '/skill' || path.startsWith('/skill/')) {
        const response = skillHttp(
          path,
          event.requestContext.http.method,
          event.headers['if-none-match'],
        );
        status = response.statusCode;
        return response;
      }
      if (['/api/public/use', '/api/public/updates'].includes(path) && deps.products) {
        if (event.requestContext.http.method !== 'POST')
          return {
            ...json((status = 405), context.awsRequestId, { error: 'method_not_allowed' }),
            headers: { allow: 'POST' } as Record<string, string>,
          };
        const raw = event.isBase64Encoded
          ? Buffer.from(event.body ?? '', 'base64').toString('utf8')
          : (event.body ?? '{}');
        if (Buffer.byteLength(raw) > 16384)
          throw new CatalogError(413, 'too_large', 'Request is too large.');
        let input: unknown;
        try {
          input = JSON.parse(raw);
        } catch {
          throw new CatalogError(400, 'invalid_json', 'Send a JSON object.');
        }
        const principal =
          path === '/api/public/use' ? await installer(event) : await publicPrincipal(event);
        await throttle(deps.catalog.store, clientIp(event), principal?.sub, true);
        if (path === '/api/public/use')
          await harvest(
            deps.catalog.store,
            clientIp(event),
            principal!.sub,
            { slug: (input as Record<string, unknown>)?.slug },
            undefined,
            deps.log,
          );
        else await harvestUpdates(deps.catalog.store, clientIp(event), principal?.sub, input);
        const value =
          path === '/api/public/use'
            ? await new Engagement(deps.products, deps.catalog).use(principal!, input)
            : await deps.catalog.updates(input);
        return json(
          (status = 200),
          context.awsRequestId,
          principal && deps.delivery ? await deps.delivery.protect(principal, value) : value,
        );
      }
      if (
        (path.startsWith('/s/') ||
          path.startsWith('/creator/') ||
          path.startsWith('/@') ||
          ['/', '/browse', '/browse/', '/index.html'].includes(path)) &&
        deps.pageAssets &&
        ['GET', 'HEAD'].includes(event.requestContext.http.method)
      ) {
        const principal = await publicPrincipal(event);
        await throttle(deps.catalog.store, clientIp(event), principal?.sub);
        const assets = await deps.pageAssets();
        let body: string;
        const templatePage = path.startsWith('/s/');
        try {
          let slug: string | undefined;
          if (templatePage) {
            const id = path.slice(3).replace(/\/$/, '');
            slug = SHORT_ID.test(id) ? await deps.catalog.store.shortSlug(id) : undefined;
            await harvest(
              deps.catalog.store,
              clientIp(event),
              principal?.sub,
              { slug: slug ?? `short:${id}` },
              undefined,
              deps.log,
            );
            if (!slug) throw new CatalogError(404, 'not_found', 'Template not found.');
          }
          body =
            (path.startsWith('/creator/') || path.startsWith('/@')) && deps.products
              ? await creatorPage(new Engagement(deps.products, deps.catalog), path, assets)
              : await (templatePage ? recipePage : marketplacePage)(
                  deps.catalog,
                  templatePage
                    ? `/s/${slug}`
                    : path === '/index.html'
                      ? '/'
                      : path.replace(/\/$/, '') || '/',
                  assets,
                );
        } catch (error) {
          // A browser asked for a page: a missing or removed template or creator
          // gets the site's not-found page, not the API's JSON error.
          if (error instanceof CatalogError && [404, 410].includes(error.status)) {
            if (error.status === 404 && templatePage)
              await harvest(
                deps.catalog.store,
                clientIp(event),
                principal?.sub,
                { missing: true },
                undefined,
                deps.log,
              );
            return htmlPage((status = error.status), notFoundPage(assets));
          }
          throw error;
        }
        return htmlPage((status = 200), body);
      }
      // Any other page path that reaches the API (CloudFront falls back here
      // when the site bucket has no such file) is a missing page. /api/* keeps
      // its JSON errors.
      if (
        !path.startsWith('/api/') &&
        path !== '/api' &&
        deps.pageAssets &&
        ['GET', 'HEAD'].includes(event.requestContext.http.method)
      ) {
        await throttle(deps.catalog.store, clientIp(event), undefined);
        return htmlPage((status = 404), notFoundPage(await deps.pageAssets()));
      }
      if (
        /^\/api\/(account|uploads|my|review|admin|reports|engagement)(\/|$)/.test(path) &&
        deps.products
      ) {
        return json(
          (status = 200),
          context.awsRequestId,
          await productRoute(event, { ...deps, products: deps.products }),
        );
      }
      const bundle = /^\/api\/templates\/([^/]+)\/download$/.exec(path);
      const creator = /^\/api\/creators\/([^/]+)$/.exec(path);
      if ((bundle || creator) && deps.products && event.requestContext.http.method === 'GET') {
        const principal = bundle ? await installer(event) : await publicPrincipal(event);
        await throttle(deps.catalog.store, clientIp(event), principal?.sub);
        const engagement = new Engagement(deps.products, deps.catalog);
        if (creator) {
          const profile = await engagement.creator(creator[1]!);
          return json((status = 200), context.awsRequestId, {
            ...profile,
            templates: profile.templates.map(discoveryView),
          });
        }
        const query = new URLSearchParams(event.rawQueryString);
        if ([...query.keys()].some((k) => k !== 'version') || query.getAll('version').length > 1)
          throw new CatalogError(400, 'invalid_arguments', 'Invalid query.');
        await harvest(
          deps.catalog.store,
          clientIp(event),
          principal!.sub,
          { slug: bundle![1] },
          undefined,
          deps.log,
        );
        if (!deps.delivery) throw new Error('Delivery service missing');
        const location = await deps.delivery.bundle(
          principal!,
          bundle![1]!,
          query.get('version') ?? undefined,
        );
        status = 302;
        return { statusCode: 302, headers: { location, 'cache-control': 'no-store' }, body: '' };
      }
      const detail = /^\/api\/templates\/([^/]+)(\/preview)?$/.exec(path);
      if (path !== '/api/templates' && !detail)
        return json((status = 404), context.awsRequestId, { error: 'not_found' });
      if (event.requestContext.http.method !== 'GET')
        return {
          ...json((status = 405), context.awsRequestId, { error: 'method_not_allowed' }),
          headers: { ...json(405, context.awsRequestId, {}).headers, allow: 'GET' },
        };
      const principal =
        detail && !detail[2] ? await installer(event) : await publicPrincipal(event);
      await throttle(deps.catalog.store, clientIp(event), principal?.sub);
      const query = new URLSearchParams(event.rawQueryString);
      // Repeated scalar arguments are ambiguous; tags are the only multi-value filter.
      for (const key of new Set(query.keys()))
        if (key !== 'tags' && query.getAll(key).length > 1)
          throw new CatalogError(400, 'invalid_arguments', 'Duplicate query parameter.');
      let result;
      if (detail) {
        await harvest(
          deps.catalog.store,
          clientIp(event),
          principal?.sub,
          { slug: detail[1] },
          undefined,
          deps.log,
        );
        if ([...query.keys()].some((key) => key !== 'version'))
          throw new CatalogError(400, 'invalid_arguments', 'Unknown query parameter.');
        result = await deps.catalog[detail[2] ? 'preview' : 'get']({
          slug: detail[1],
          ...(query.has('version') ? { version: query.get('version') } : {}),
        });
        if (deps.products)
          result = {
            ...result,
            viewer_rating: await new Engagement(deps.products, deps.catalog).viewerRating(
              result.slug,
              principal?.sub,
            ),
          };
        if (deps.products && !detail[2])
          await new Engagement(deps.products, deps.catalog).download(
            result.slug,
            clientIp(event),
            principal?.sub,
          );
      } else {
        const args: Record<string, unknown> = Object.fromEntries(query);
        if (query.has('limit')) args.limit = Number(query.get('limit'));
        if (query.has('tags')) args.tags = query.getAll('tags');
        result = await deps.catalog.list(args);
      }
      return json(
        (status = 200),
        context.awsRequestId,
        principal && deps.delivery && !detail?.[2]
          ? await deps.delivery.protect(principal, result)
          : result,
      );
    } catch (caught) {
      let error: unknown = caught;
      if (
        error instanceof CatalogError &&
        error.status === 404 &&
        /^\/api\/templates\//.test(event.rawPath)
      ) {
        try {
          await harvest(
            deps.catalog.store,
            clientIp(event),
            undefined,
            { missing: true },
            undefined,
            deps.log,
          );
        } catch (limited) {
          error = limited;
        }
      }
      if (error instanceof AuthError) {
        if (
          error.status === 401 &&
          event.rawPath.endsWith('/download') &&
          event.headers.accept?.includes('text/html')
        )
          return {
            statusCode: (status = 302),
            headers: {
              location: `/api/auth/login?return_to=${encodeURIComponent(event.rawPath + (event.rawQueryString ? '?' + event.rawQueryString : ''))}`,
              'cache-control': 'no-store',
            },
            body: '',
          };
        const response = json((status = error.status), context.awsRequestId, {
          error: error.code,
          ...(error.status === 401 && /^\/api\/engagement\/(rate|rating\/)/.test(event.rawPath)
            ? { message: 'Sign in to rate this template.', sign_in_url: '/api/auth/login' }
            : {}),
        });
        return {
          ...response,
          headers: {
            ...response.headers,
            'www-authenticate': wwwAuthenticate(deps.issuer, 'api', error),
          },
        };
      }
      if (error instanceof CatalogError) {
        const response = json((status = error.status), context.awsRequestId, {
          error: error.code,
          message: error.message,
          ...(error instanceof ValidationError ? { findings: error.findings } : {}),
        });
        return {
          ...response,
          headers: {
            ...response.headers,
            ...(error instanceof RateLimitError ? { 'retry-after': String(error.retryAfter) } : {}),
          },
        };
      }
      errorName = errorClass(error);
      return json((status = 500), context.awsRequestId, {
        error: 'internal_error',
        message: 'Unable to complete the request.',
      });
    } finally {
      // No path, query, identity, payload or dependency error can enter logs.
      deps.log({
        event: 'api.request',
        requestId: context.awsRequestId,
        status,
        durationMs: Date.now() - started,
        ...(errorName ? { errorName } : {}),
      });
    }
  };
  return async (event: APIGatewayProxyEventV2, context: Context) => {
    const response = await handle(event, context);
    // HEAD follows the same page lookup and errors as GET, without a response body.
    return event.requestContext.http.method === 'HEAD' ? { ...response, body: '' } : response;
  };
}
export const handler = (event: APIGatewayProxyEventV2, context: Context) =>
  createApiHandler({
    catalog: runtimeCatalog(),
    delivery: new Delivery(
      runtimeCatalog(),
      runtimeProducts(),
      runtimeSigningKey,
      process.env.AUTH_ISSUER ?? 'https://ohhana.ai',
    ),
    pageAssets,
    products: runtimeProducts(),
    guard: runtimeGuard,
    issuer: process.env.AUTH_ISSUER ?? 'https://ohhana.ai',
    log: (entry) => (entry.status === 500 ? console.error(entry) : console.info(entry)),
  })(event, context);
