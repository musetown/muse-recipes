import type { Context, LambdaFunctionURLEvent } from 'aws-lambda';
import { Readable, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { runtimeGuard, runtimeSigningKey } from '@muse-recipes/auth/runtime';
import { AuthError, wwwAuthenticate } from '@muse-recipes/auth/guard';
import { runtimeCatalog } from '../../api/src/catalog/runtime';
import { runtimeProducts } from '../../api/src/product/runtime';
import { Delivery, deliveryPrincipal } from '../../api/src/product/delivery';
import { CatalogError } from '../../api/src/catalog/model';
import { RateLimitError, throttle } from '../../api/src/catalog/rate-limit';
import { handler as mcp } from './handler';

declare const awslambda: {
  streamifyResponse(
    fn: (event: LambdaFunctionURLEvent, stream: Writable, context: Context) => Promise<void>,
  ): unknown;
  HttpResponseStream: {
    from(
      stream: Writable,
      metadata: { statusCode: number; headers: Record<string, string> },
    ): Writable;
  };
};
/** Function URL streaming avoids the buffered 6 MB ceiling for 25 MB bundles.
 * No S3 redirect is exposed. Tickets are rechecked against expiry, account binding (if present), and live template state.
 */
export const handler = awslambda.streamifyResponse(async (event, stream, context) => {
  if (event.rawPath === '/mcp') {
    const response = await mcp(event, context);
    await pipeline(
      Readable.from([response.body ?? '']),
      awslambda.HttpResponseStream.from(stream, {
        statusCode: response.statusCode ?? 200,
        headers: Object.fromEntries(
          Object.entries(response.headers ?? {}).map(([k, v]) => [k, String(v)]),
        ),
      }),
    );
    return;
  }
  const issuer = process.env.AUTH_ISSUER ?? 'https://ohhana.ai';
  let statusCode = 200,
    headers: Record<string, string> = { 'cache-control': 'no-store' },
    body: string | Buffer;
  try {
    const catalog = runtimeCatalog();
    await throttle(catalog.store, event.requestContext.http.sourceIp, undefined);
    if (event.requestContext.http.method !== 'GET')
      throw new CatalogError(405, 'method_not_allowed', 'Use GET.');
    const p = await deliveryPrincipal(runtimeGuard(), event);
    const match = /^\/delivery\/([^/]+)$/.exec(event.rawPath);
    if (!match)
      throw new CatalogError(403, 'signed_link_required', 'Request a signed download link.');
    const result = await new Delivery(catalog, runtimeProducts(), runtimeSigningKey, issuer).read(
      p,
      match[1]!,
      event.requestContext.http.sourceIp,
    );
    body = result.bytes;
    headers = result.headers;
  } catch (error) {
    statusCode = error instanceof AuthError || error instanceof CatalogError ? error.status : 500;
    body = JSON.stringify({
      error:
        error instanceof AuthError || error instanceof CatalogError ? error.code : 'internal_error',
    });
    headers['content-type'] = 'application/json';
    if (error instanceof AuthError)
      headers['www-authenticate'] = wwwAuthenticate(issuer, 'mcp', error);
    if (error instanceof RateLimitError) headers['retry-after'] = String(error.retryAfter);
  }
  console.info({ event: 'delivery.request', status: statusCode, requestId: context.awsRequestId });
  await pipeline(
    Readable.from([body]),
    awslambda.HttpResponseStream.from(stream, { statusCode, headers }),
  );
});
