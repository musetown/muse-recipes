import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { SSMClient } from '@aws-sdk/client-ssm';
import { ENV } from './config';
import { createGuard, type Guard } from './guard';
import { DynamoAuthStore } from './lib/dynamo-store';
import { ConfigurationError, signingKeyFromSsm } from './lib/secrets';

let guard: Guard | undefined;

/** Lazy wiring for API/MCP middleware; no credential lookup on public requests. */
export function runtimeGuard(): Guard {
  if (guard) return guard;
  const setting = (name: string) => {
    const value = process.env[name];
    if (!value) throw new ConfigurationError(`Environment variable ${name} is not set`);
    return value;
  };
  guard = createGuard({
    issuer: setting(ENV.issuer),
    signingKey: signingKeyFromSsm({
      name: setting(ENV.signingKeyParameter),
      ssm: new SSMClient({}),
    }),
    current: new DynamoAuthStore(
      DynamoDBDocumentClient.from(new DynamoDBClient({})),
      setting(ENV.tableName),
    ),
  });
  return guard;
}
