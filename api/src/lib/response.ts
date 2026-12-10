import type { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

/**
 * A JSON response that is never cached and always carries the request's
 * correlation ID, in the body and in `x-request-id`, so a user can quote it
 * (DESIGN.md §3.10).
 */
export function json(
  statusCode: number,
  requestId: string,
  body: Record<string, unknown>,
): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-request-id': requestId,
    },
    body: JSON.stringify({ ...body, requestId }),
  };
}

/**
 * The class of an unexpected error, for the request log, e.g. `AccessDeniedException`.
 * Only an identifier-shaped name is kept: messages can carry keys, names or payloads.
 */
export function errorClass(error: unknown): string {
  const name = error instanceof Error ? error.name : typeof error;
  return /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(name) ? name : 'Unknown';
}
