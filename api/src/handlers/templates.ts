import { pageAssets, recipePage, marketplacePage } from '../product/pages';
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
import { RateLimitError, throttle } from '../catalog/rate-limit';
import { json } from '../lib/response';

interface Deps {
  catalog: Catalog;
  products?: Products;
  pageAssets?: () => Promise<string>;
  guard: () => Guard;
  issuer: string;
  log: (entry: Record<string, unknown>) => void;
}
export function createApiHandler(deps: Deps) {
  return async (event: APIGatewayProxyEventV2, context: Context) => {
    let status = 500;
    const started = Date.now();
    try {
      const path = event.rawPath;
      if (
        (path.startsWith('/recipe/') ||
          ['/', '/browse', '/browse/', '/index.html'].includes(path)) &&
        deps.pageAssets &&
        event.requestContext.http.method === 'GET'
      ) {
        await throttle(deps.catalog.store, event.requestContext.http.sourceIp, undefined);
        const body = await (path.startsWith('/recipe/') ? recipePage : marketplacePage)(
          deps.catalog,
          path === '/index.html' ? '/' : path.replace(/\/$/, '') || '/',
          await deps.pageAssets(),
        );
        status = 200;
        return {
          statusCode: 200,
          headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
          body,
        };
      }
      if (/^\/api\/(account|uploads|my|review)(\/|$)/.test(path) && deps.products) {
        return json(
          (status = 200),
          context.awsRequestId,
          await productRoute(event, { ...deps, products: deps.products }),
        );
      }
      const detail = /^\/api\/templates\/([^/]+)$/.exec(path);
      if (path !== '/api/templates' && !detail)
        return json((status = 404), context.awsRequestId, { error: 'not_found' });
      if (event.requestContext.http.method !== 'GET')
        return {
          ...json((status = 405), context.awsRequestId, { error: 'method_not_allowed' }),
          headers: { ...json(405, context.awsRequestId, {}).headers, allow: 'GET' },
        };
      const headers = Object.fromEntries(
        Object.entries(event.headers).map(([k, v]) => [k.toLowerCase(), v]),
      );
      const principal =
        headers.authorization === undefined
          ? undefined
          : await authorizeApi(deps.guard(), deps.issuer, { method: 'GET', headers });
      await throttle(deps.catalog.store, event.requestContext.http.sourceIp, principal?.sub);
      const query = new URLSearchParams(event.rawQueryString);
      // Repeated scalar arguments are ambiguous; tags are the only multi-value filter.
      for (const key of new Set(query.keys()))
        if (key !== 'tags' && query.getAll(key).length > 1)
          throw new CatalogError(400, 'invalid_arguments', 'Duplicate query parameter.');
      let result;
      if (detail) {
        if ([...query.keys()].some((key) => key !== 'version'))
          throw new CatalogError(400, 'invalid_arguments', 'Unknown query parameter.');
        result = await deps.catalog.get({
          slug: detail[1],
          ...(query.has('version') ? { version: query.get('version') } : {}),
        });
      } else {
        const args: Record<string, unknown> = Object.fromEntries(query);
        if (query.has('limit')) args.limit = Number(query.get('limit'));
        if (query.has('tags')) args.tags = query.getAll('tags');
        result = await deps.catalog.list(args);
      }
      return json((status = 200), context.awsRequestId, result);
    } catch (error) {
      if (error instanceof AuthError) {
        const response = json((status = error.status), context.awsRequestId, { error: error.code });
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
      });
    }
  };
}
export const handler = (event: APIGatewayProxyEventV2, context: Context) =>
  createApiHandler({
    catalog: runtimeCatalog(),
    pageAssets,
    products: runtimeProducts(),
    guard: runtimeGuard,
    issuer: process.env.AUTH_ISSUER ?? 'https://muse-recipes.com',
    log: (entry) => (entry.status === 500 ? console.error(entry) : console.info(entry)),
  })(event, context);
