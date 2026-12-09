import { GetParameterCommand, type SSMClient } from '@aws-sdk/client-ssm';
import { TTL } from '../config';
import { MIN_KEY_LENGTH } from './jwt';

/**
 * A deploy input is missing or unusable. The message names the parameter and
 * never its value.
 */
export class ConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigurationError';
  }
}

export interface SecretOptions {
  /** Name of an SSM SecureString parameter. */
  readonly name: string;
  readonly ssm: Pick<SSMClient, 'send'>;
  /** Shorter values are refused. */
  readonly minLength?: number;
  /** Seconds a value is kept before it is read again. */
  readonly cacheSeconds?: number;
  /** Milliseconds since the epoch. */
  readonly now?: () => number;
}

/**
 * Reads a secret from SSM Parameter Store when it is first needed and keeps it
 * in memory for a few minutes, so a warm Lambda makes no call per request and a
 * replaced parameter is picked up without a deploy.
 */
export function ssmSecret(options: SecretOptions): () => Promise<string> {
  const { name, ssm, minLength = 1, cacheSeconds = TTL.secretCache, now = Date.now } = options;
  let cached: { value: Promise<string>; until: number } | undefined;

  const read = async (): Promise<string> => {
    let value: string | undefined;
    try {
      const result = await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
      value = result.Parameter?.Value;
    } catch (error) {
      const reason = error instanceof Error ? error.name : 'unknown error';
      throw new ConfigurationError(`Cannot read SSM parameter ${name}: ${reason}`);
    }
    const trimmed = value?.trim() ?? '';
    if (trimmed.length < minLength) {
      throw new ConfigurationError(
        `SSM parameter ${name} must hold at least ${minLength} characters`,
      );
    }
    return trimmed;
  };

  return () => {
    if (!cached || cached.until <= now()) {
      const value = read();
      cached = { value, until: now() + cacheSeconds * 1000 };
      // A failure is not kept: the next request tries again.
      value.catch(() => {
        if (cached?.value === value) cached = undefined;
      });
    }
    return cached.value;
  };
}

/** The key that signs and verifies every JWT. The API and MCP Lambdas read it the same way. */
export function signingKeyFromSsm(
  options: Omit<SecretOptions, 'minLength'>,
): () => Promise<string> {
  return ssmSecret({ ...options, minLength: MIN_KEY_LENGTH });
}
