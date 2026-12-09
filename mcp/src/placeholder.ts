import type { Context, LambdaFunctionURLEvent, LambdaFunctionURLResult } from 'aws-lambda';

/**
 * M2 stand-in for the MCP server at `/mcp`, so the CloudFront behaviour, the
 * Function URL and the alarms have something real behind them. M3 replaces it
 * with the Streamable HTTP server (DESIGN.md §2.2).
 *
 * It answers 404, not 5xx, and logs at INFO: nothing is broken, the server does
 * not exist yet, and the MCP alarm fires on any ERROR line.
 */
export function handler(event: LambdaFunctionURLEvent, context: Context): LambdaFunctionURLResult {
  // The function logs in Lambda's JSON format, which adds the timestamp, level
  // and request ID. Method and path only: no headers, query string or body.
  console.info({
    event: 'mcp.placeholder',
    method: event.requestContext.http.method,
    path: event.rawPath,
  });

  const requestId = context.awsRequestId;
  return {
    statusCode: 404,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-request-id': requestId,
    },
    body: JSON.stringify({
      error: 'not_available',
      message: 'The Muse Recipes MCP server is not available yet.',
      requestId,
    }),
  };
}
