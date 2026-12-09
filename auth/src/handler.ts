import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
  Context,
} from 'aws-lambda';
import { createAuthApp } from './app';
import { ENV, PATHS } from './config';
import { parseCookies } from './lib/cookies';
import { DynamoAuthStore } from './lib/dynamo-store';
import type { AuthRequest, AuthResponse } from './lib/http';
import { ConfigurationError, signingKeyFromSsm, ssmSecret } from './lib/secrets';
import type { AuthDeps, LogEntry } from './routes/context';

/**
 * The auth Lambda (DESIGN.md §3.6), behind the HTTP API at `/api/auth/*` and
 * `/.well-known/oauth-*`. This file is only the wiring: environment, AWS
 * clients, and the conversion between API Gateway's event and `AuthRequest`.
 */

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new ConfigurationError(`Environment variable ${name} is not set`);
  return value;
}

/** The function logs in Lambda's JSON format, which adds the timestamp and request ID. */
function log({ level, ...entry }: LogEntry): void {
  console[level](entry);
}

export function dependencies(): AuthDeps {
  const issuer = setting(ENV.issuer);
  const ssm = new SSMClient({});
  const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
  });
  return {
    issuer,
    store: new DynamoAuthStore(dynamo, setting(ENV.tableName)),
    signingKey: signingKeyFromSsm({ name: setting(ENV.signingKeyParameter), ssm }),
    google: {
      clientId: setting(ENV.googleClientId),
      clientSecret: ssmSecret({ name: setting(ENV.googleClientSecretParameter), ssm }),
      redirectUri: `${issuer}${PATHS.googleCallback}`,
      fetch,
    },
    now: () => new Date(),
    log,
  };
}

export function toRequest(event: APIGatewayProxyEventV2, requestId: string): AuthRequest {
  return {
    method: event.requestContext.http.method.toUpperCase(),
    path: event.rawPath,
    query: new URLSearchParams(event.rawQueryString),
    headers: Object.fromEntries(
      Object.entries(event.headers).map(([name, value]) => [name.toLowerCase(), value]),
    ),
    cookies: parseCookies((event.cookies ?? []).flatMap((value) => value.split(';'))),
    body: event.isBase64Encoded
      ? Buffer.from(event.body ?? '', 'base64').toString('utf8')
      : (event.body ?? ''),
    requestId,
  };
}

export function toResult(response: AuthResponse): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode: response.status,
    headers: response.headers,
    ...(response.cookies.length > 0 ? { cookies: response.cookies } : {}),
    body: response.body,
  };
}

// Built on the first request and kept while the Lambda stays warm.
let app: ReturnType<typeof createAuthApp> | undefined;

export async function handler(
  event: APIGatewayProxyEventV2,
  context: Context,
): Promise<APIGatewayProxyStructuredResultV2> {
  app ??= createAuthApp(dependencies());
  return toResult(await app(toRequest(event, context.awsRequestId)));
}
