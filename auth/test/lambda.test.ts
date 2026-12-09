import { GetParameterCommand } from '@aws-sdk/client-ssm';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAuthApp } from '../src/app';
import { toRequest, toResult } from '../src/handler';
import { ConfigurationError, signingKeyFromSsm, ssmSecret } from '../src/lib/secrets';
import type { AuthDeps } from '../src/routes/context';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Lambda wiring', () => {
  it('turns an API Gateway event into a request, cookies and base64 body included', () => {
    const request = toRequest(
      {
        rawPath: '/api/auth/token',
        rawQueryString: 'a=1',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://x' },
        cookies: ['__Host-mr_at=abc', '__Secure-mr_rt=d=e'],
        body: Buffer.from('grant_type=refresh_token').toString('base64'),
        isBase64Encoded: true,
        requestContext: { http: { method: 'post' } },
      } as unknown as APIGatewayProxyEventV2,
      'req-1',
    );
    expect(request).toMatchObject({
      method: 'POST',
      path: '/api/auth/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://x' },
      cookies: { '__Host-mr_at': 'abc', '__Secure-mr_rt': 'd=e' },
      body: 'grant_type=refresh_token',
      requestId: 'req-1',
    });
    expect(request.query.get('a')).toBe('1');
  });

  it('sends each Set-Cookie separately, as API Gateway wants', () => {
    expect(
      toResult({ status: 302, headers: { location: '/' }, cookies: ['a=1', 'b=2'], body: '' }),
    ).toEqual({ statusCode: 302, headers: { location: '/' }, cookies: ['a=1', 'b=2'], body: '' });
  });
});

describe('secrets from SSM Parameter Store', () => {
  const ssmReturning = (value: string | undefined) => {
    const send = vi.fn(() => Promise.resolve({ Parameter: { Value: value } }));
    return { send };
  };

  it('reads a SecureString with decryption once, then serves it from memory for 5 minutes', async () => {
    const ssm = ssmReturning('k'.repeat(40));
    let clock = 0;
    const key = signingKeyFromSsm({
      name: '/muse-recipes/prod/auth/signing-key',
      ssm,
      now: () => clock,
    });
    await key();
    await key();
    expect(ssm.send).toHaveBeenCalledTimes(1);
    const command = ssm.send.mock.calls[0] as unknown as [GetParameterCommand];
    expect(command[0].input).toEqual({
      Name: '/muse-recipes/prod/auth/signing-key',
      WithDecryption: true,
    });
    clock += 5 * 60 * 1000;
    await key();
    expect(ssm.send).toHaveBeenCalledTimes(2);
  });

  it('refuses a signing key under 32 characters, naming the parameter but not the value', async () => {
    const key = signingKeyFromSsm({ name: '/p/signing-key', ssm: ssmReturning('short-value') });
    const error = await key().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConfigurationError);
    expect(String(error)).toContain('/p/signing-key');
    expect(String(error)).not.toContain('short-value');
  });

  it('does not keep a failure: the next call tries again', async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('nope'), { name: 'ParameterNotFound' }))
      .mockResolvedValueOnce({ Parameter: { Value: 'ok' } });
    const secret = ssmSecret({ name: '/p/x', ssm: { send } as never });
    await expect(secret()).rejects.toThrow('Cannot read SSM parameter /p/x: ParameterNotFound');
    await expect(secret()).resolves.toBe('ok');
  });

  it('answers 503 "not configured" while a deploy input is missing, and logs which one', async () => {
    const logs: unknown[] = [];
    const app = createAuthApp({
      issuer: 'https://muse-recipes.com',
      signingKey: () =>
        Promise.reject(new ConfigurationError('SSM parameter /p/signing-key is missing')),
      log: (entry: unknown) => logs.push(entry),
      now: () => new Date(),
    } as unknown as AuthDeps);
    const response = await app({
      method: 'GET',
      path: '/api/auth/login',
      query: new URLSearchParams(),
      headers: {},
      cookies: {},
      body: '',
      requestId: 'r',
    });
    expect(response.status).toBe(503);
    expect(JSON.parse(response.body)).toMatchObject({ error: 'not_configured', requestId: 'r' });
    expect(logs).toContainEqual(
      expect.objectContaining({ level: 'error', event: 'auth.not_configured' }),
    );
  });
});
