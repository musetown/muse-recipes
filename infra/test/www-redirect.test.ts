import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { wwwRedirectFunctionCode } from '../lib/www-redirect';
import { resourcesOf, synthesize } from './app';

interface QueryValue {
  value: string;
  multiValue?: { value: string }[];
}
interface ViewerRequest {
  method: string;
  uri: string;
  querystring: Record<string, QueryValue>;
  headers: Record<string, { value: string }>;
}
interface Redirect {
  statusCode: number;
  statusDescription: string;
  headers: { location: { value: string } };
}
type Handler = (event: { request: ViewerRequest }) => ViewerRequest | Redirect;

const code = wwwRedirectFunctionCode({
  apex: 'ohhana.ai',
  redirects: ['www.ohhana.ai', 'muse-recipes.com', 'www.muse-recipes.com'],
});

// Run the exact source CloudFront would, the way its runtime does: as a script
// that defines a global `handler`, in a context with nothing of Node in it.
const handler = runInNewContext(`${code}\nhandler;`) as Handler;

function request(
  host: string | undefined,
  uri = '/',
  querystring: Record<string, QueryValue> = {},
): ViewerRequest {
  return { method: 'GET', uri, querystring, headers: host ? { host: { value: host } } : {} };
}

describe('www redirect function', () => {
  it('redirects legacy pages, API, MCP and OAuth paths before any path rewrite', () => {
    for (const host of [
      'muse-recipes.com',
      'www.muse-recipes.com',
      'www.ohhana.ai',
      'WWW.OHHANA.AI',
    ]) {
      for (const uri of [
        '/report',
        '/start',
        '/api/templates',
        '/mcp',
        '/.well-known/oauth-authorization-server',
      ]) {
        const input = request(host, uri, { q: { value: '%2F%26%3D' } });
        input.method = 'POST';
        // 308, not 301: a client may turn a redirected POST into a GET.
        expect(handler({ request: input })).toEqual({
          statusCode: 308,
          statusDescription: 'Permanent Redirect',
          headers: { location: { value: `https://ohhana.ai${uri}?q=%2F%26%3D` } },
        });
      }
    }
  });

  it('is the code in the synthesized stack', () => {
    const fn = Object.values(resourcesOf(synthesize().main, 'AWS::CloudFront::Function')).find(
      (r) => r.Properties.Name === 'muse-recipes-prod-www-redirect',
    )!;
    expect(fn.Properties.FunctionCode).toBe(code);
  });

  it('sends www to the apex with a 301', () => {
    expect(handler({ request: request('www.ohhana.ai') })).toEqual({
      statusCode: 301,
      statusDescription: 'Moved Permanently',
      headers: { location: { value: 'https://ohhana.ai/' } },
    });
  });

  it('keeps the path', () => {
    const response = handler({
      request: request('www.ohhana.ai', '/recipe/apartment-gym-workout'),
    });
    expect(response).toMatchObject({
      headers: { location: { value: 'https://ohhana.ai/recipe/apartment-gym-workout' } },
    });
  });

  it('keeps the query string, repeated keys included, exactly as sent', () => {
    const response = handler({
      request: request('www.ohhana.ai', '/browse', {
        q: { value: 'meal%20plan' },
        tag: { value: 'a', multiValue: [{ value: 'a' }, { value: 'b' }] },
        flag: { value: '' },
      }),
    });
    expect(response).toMatchObject({
      headers: {
        location: { value: 'https://ohhana.ai/browse?q=meal%20plan&tag=a&tag=b&flag=' },
      },
    });
  });

  it('rewrites apex pages to static directory indexes and keeps queries', () => {
    const apex = request('ohhana.ai', '/start', { a: { value: '1' } });
    expect(handler({ request: apex })).toMatchObject({
      uri: '/start/index.html',
      querystring: { a: { value: '1' } },
    });
  });

  it('rewrites both slash variants, including account and review pages', () => {
    for (const path of [
      '/start',
      '/status',
      '/report',
      '/create',
      '/upload',
      '/account',
      '/submissions',
      '/review',
      '/admin',
      '/privacy',
      '/terms',
    ]) {
      for (const suffix of ['', '/'])
        expect(handler({ request: request('ohhana.ai', path + suffix) })).toMatchObject({
          uri: path + '/index.html',
        });
    }
  });

  it('normalizes the dynamic browse route', () => {
    expect(handler({ request: request('ohhana.ai', '/browse/') })).toMatchObject({
      uri: '/browse',
    });
  });

  it('preserves API, MCP, OAuth metadata, static files and unknown routes', () => {
    for (const path of [
      '/',
      '/api/templates',
      '/browse',
      '/recipe/apartment-gym-workout',
      '/recipe/apartment-gym-workout/',
      '/api/auth/authorize',
      '/mcp',
      '/.well-known/oauth-authorization-server',
      '/assets/templates/example.png',
      '/static/site.js',
      '/connect.html',
      '/unknown',
      '/report/index.html',
      '/recipe/../../api',
    ]) {
      expect(handler({ request: request('ohhana.ai', path) })).toMatchObject({ uri: path });
    }
  });

  it('passes any other host through, and a request with no Host header', () => {
    for (const host of ['d111111abcdef8.cloudfront.net', 'WWW.ohhana.ai.evil.example', undefined]) {
      const other = request(host);
      expect(handler({ request: other })).toBe(other);
    }
  });

  it('sticks to syntax the CloudFront Functions runtime is sure to accept', () => {
    expect(code).not.toMatch(/=>|\bconst\b|\blet\b|`|\?\.|\?\?|\.\.\./);
  });
});
