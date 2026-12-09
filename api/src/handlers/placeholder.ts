import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
  Context,
} from 'aws-lambda';
import { json } from '../lib/response';

/**
 * M2 stand-in for every `/api/*` route, so the CloudFront behaviour, the HTTP
 * API and the alarms have something real behind them. M3 replaces it with the
 * template handlers.
 *
 * It answers 404, not 5xx: nothing is broken, the route does not exist yet, and
 * a 5xx here would trip the API alarm on every stray request.
 */
export function handler(
  event: APIGatewayProxyEventV2,
  context: Context,
): APIGatewayProxyStructuredResultV2 {
  // The function logs in Lambda's JSON format, which adds the timestamp, level
  // and request ID. Method and path only: no headers, query string or body.
  console.info({
    event: 'api.placeholder',
    method: event.requestContext.http.method,
    path: event.rawPath,
  });

  return json(404, context.awsRequestId, {
    error: 'not_available',
    message: 'The Muse Recipes API is not available yet.',
  });
}
