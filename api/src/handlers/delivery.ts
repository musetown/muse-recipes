import { clientIp } from '../catalog/client-ip';
import type { APIGatewayProxyEventV2, Context } from 'aws-lambda';
import { AuthError, wwwAuthenticate, type Guard } from '@muse-recipes/auth/guard';
import { CatalogError } from '../catalog/model';
import { RateLimitError, throttle } from '../catalog/rate-limit';
import { deliveryPrincipal, type Delivery } from '../product/delivery';

/** Return bytes for the streaming adapter; never a redirect to an unbound object URL. */
export function createDeliveryHandler(deps: {
  delivery: Delivery;
  guard: () => Guard;
  issuer: string;
  log: (entry: Record<string, unknown>) => void;
}) {
  return async (event: APIGatewayProxyEventV2, context: Context) => {
    let statusCode = 200;
    let headers: Record<string, string> = { 'cache-control': 'no-store' };
    let body: string | Buffer;
    try {
      await throttle(deps.delivery.catalog.store, clientIp(event), undefined);
      if (event.requestContext.http.method !== 'GET')
        throw new CatalogError(405, 'method_not_allowed', 'Use GET.');
      const p = await deliveryPrincipal(deps.guard(), event);
      const match = /^\/delivery\/([^/]+)$/.exec(event.rawPath);
      if (!match)
        throw new CatalogError(403, 'signed_link_required', 'Request a signed download link.');
      const result = await deps.delivery.read(p, match[1]!, clientIp(event));
      body = result.bytes;
      headers = result.headers;
    } catch (error) {
      statusCode = error instanceof AuthError || error instanceof CatalogError ? error.status : 500;
      body = JSON.stringify({
        error:
          error instanceof AuthError || error instanceof CatalogError
            ? error.code
            : 'internal_error',
      });
      headers['content-type'] = 'application/json';
      if (error instanceof AuthError)
        headers['www-authenticate'] = wwwAuthenticate(deps.issuer, 'mcp', error);
      if (error instanceof RateLimitError) headers['retry-after'] = String(error.retryAfter);
      if (statusCode === 405) headers.allow = 'GET';
    }
    deps.log({ event: 'delivery.request', status: statusCode, requestId: context.awsRequestId });
    return { statusCode, headers, body };
  };
}
