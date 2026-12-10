import type { Context, LambdaFunctionURLEvent } from 'aws-lambda';
import { Readable, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { runtimeGuard, runtimeSigningKey } from '@muse-recipes/auth/runtime';
import { runtimeCatalog } from '../../api/src/catalog/runtime';
import { runtimeProducts } from '../../api/src/product/runtime';
import { Delivery } from '../../api/src/product/delivery';
import { createDeliveryHandler } from '../../api/src/handlers/delivery';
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
/** Streaming avoids the buffered 6 MB ceiling for 25 MB bundles. */
export const handler = awslambda.streamifyResponse(async (event, stream, context) => {
  const issuer = process.env.AUTH_ISSUER ?? 'https://ohhana.ai';
  const response =
    event.rawPath === '/mcp'
      ? await mcp(event, context)
      : await createDeliveryHandler({
          delivery: new Delivery(runtimeCatalog(), runtimeProducts(), runtimeSigningKey, issuer),
          guard: runtimeGuard,
          issuer,
          log: (entry) => (entry.status === 500 ? console.error(entry) : console.info(entry)),
        })(event, context);
  await pipeline(
    Readable.from([response.body ?? '']),
    awslambda.HttpResponseStream.from(stream, {
      statusCode: response.statusCode ?? 200,
      headers: Object.fromEntries(
        Object.entries(response.headers ?? {}).map(([k, v]) => [k, String(v)]),
      ),
    }),
  );
});
