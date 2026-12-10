import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { mcpAuthHeaderFunctionCode } from '../lib/mcp-auth-header';
import { resourcesOf, synthesize } from './app';

type Headers = Record<string, { value: string }>;
type Handler = (event: { response: { statusCode: number; headers: Headers } }) => {
  statusCode: number;
  headers: Headers;
};

const code = mcpAuthHeaderFunctionCode();
const handler = runInNewContext(`${code}\nhandler;`) as Handler;
const METADATA =
  'Bearer resource_metadata="https://muse-recipes.com/.well-known/oauth-protected-resource/mcp"';

describe('MCP WWW-Authenticate function', () => {
  it('is the code in the synthesized stack', () => {
    const fn = Object.values(resourcesOf(synthesize().main, 'AWS::CloudFront::Function')).find(
      (r) => r.Properties.Name === 'muse-recipes-prod-mcp-auth-header',
    );
    expect(fn?.Properties.FunctionCode).toBe(code);
  });

  it('restores the header a Function URL renamed, and drops the renamed copy', () => {
    const out = handler({
      response: {
        statusCode: 401,
        headers: { 'x-amzn-remapped-www-authenticate': { value: METADATA } },
      },
    });
    expect(out.statusCode).toBe(401);
    expect(out.headers['www-authenticate']).toEqual({ value: METADATA });
    expect(out.headers).not.toHaveProperty('x-amzn-remapped-www-authenticate');
  });

  it('keeps an existing WWW-Authenticate and leaves other responses alone', () => {
    const existing = handler({
      response: {
        statusCode: 401,
        headers: {
          'www-authenticate': { value: 'Bearer error="invalid_token"' },
          'x-amzn-remapped-www-authenticate': { value: METADATA },
        },
      },
    });
    expect(existing.headers['www-authenticate']).toEqual({ value: 'Bearer error="invalid_token"' });

    const ok = handler({
      response: { statusCode: 200, headers: { 'content-type': { value: 'application/json' } } },
    });
    expect(ok.headers).toEqual({ 'content-type': { value: 'application/json' } });
  });
});
