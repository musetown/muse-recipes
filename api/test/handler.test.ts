import type { APIGatewayProxyEventV2, Context } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { createApiHandler } from '../src/handlers/templates';
import { fixture } from './support/catalog';
const context = { awsRequestId: 'test-request' } as Context;
const request = (path = '/api/templates', query = '', method = 'GET') =>
  ({
    rawPath: path,
    rawQueryString: query,
    headers: {},
    requestContext: { http: { method, sourceIp: '192.0.2.1' } },
  }) as APIGatewayProxyEventV2;
async function setup() {
  const f = await fixture();
  const log = vi.fn();
  const handler = createApiHandler({
    catalog: f.catalog,
    pageAssets: () => Promise.resolve(''),
    issuer: 'https://ohhana.ai',
    guard: () => {
      throw new Error('Public reads must not load secrets');
    },
    log,
  });
  return { ...f, handler, log };
}
describe('API read handler', () => {
  it.each(['/', '/browse', '/browse/', '/index.html', '/recipe/apartment-gym-workout'])(
    'HEAD %s has the GET status and headers without a body',
    async (path) => {
      const { handler } = await setup();
      const get = await handler(request(path), context);
      const head = await handler(request(path, '', 'HEAD'), context);
      expect(get.statusCode).toBe(200);
      expect(get.body).toContain('<html');
      expect(head).toEqual({ ...get, body: '' });
    },
  );
  it('HEAD preserves missing-page errors without a body', async () => {
    const { handler } = await setup();
    const get = await handler(request('/recipe/missing-template'), context);
    const head = await handler(request('/recipe/missing-template', '', 'HEAD'), context);
    expect(get.statusCode).toBe(404);
    expect(head).toEqual({ ...get, body: '' });
  });
  it.each([
    '/recipe/missing-template',
    '/report',
    '/report/',
    '/report/index.html',
    '/nope',
    '/a/b/missing.html',
  ])('GET %s is the HTML not-found page with a 404', async (path) => {
    const { handler } = await setup();
    const response = await handler(request(path), context);
    expect(response.statusCode).toBe(404);
    expect(response.headers?.['content-type']).toBe('text/html; charset=utf-8');
    expect(response.headers?.['cache-control']).toBe('no-store');
    expect(response.body).toContain('<h1>Page not found.</h1>');
    expect(response.body).toContain('<a href="/">Go to the home page</a>');
    expect(response.body).toContain('<a href="/start">Connect Muse</a>');
    expect(response.body).toContain('<meta name="robots" content="noindex" />');
    expect(response.body).toContain('<title>Ohhana - Muse Spaces built by the community</title>');
    expect(response.body).toContain('Not affiliated with Meta.');
    expect(response.body).not.toContain('not_found');
  });
  it('keeps JSON errors for /api/* and for non-GET requests to page paths', async () => {
    const { handler } = await setup();
    for (const [path, method] of [
      ['/api/unknown', 'GET'],
      ['/api/templates/missing-template/preview', 'GET'],
      ['/nope', 'POST'],
    ] as const) {
      const response = await handler(request(path, '', method), context);
      expect(response.statusCode).toBe(404);
      expect(JSON.parse(response.body ?? '')).toMatchObject({ error: 'not_found' });
    }
  });
  it('GET /api/templates returns the seeded Recipe #1 shape without credentials', async () => {
    const { handler } = await setup();
    const response = await handler(request(), context);
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body ?? '')).toMatchObject({
      templates: [{ slug: 'apartment-gym-workout', version: '1.0.1' }],
      requestId: 'test-request',
    });
    expect(response.headers?.['cache-control']).toBe('no-store');
  });
  it('supports detail and pinned versions; validates unknown/repeated query parameters', async () => {
    const { handler } = await setup();
    expect(
      (
        await handler(
          request('/api/templates/apartment-gym-workout/preview', 'version=1.0.1'),
          context,
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await handler(
          request('/api/templates/apartment-gym-workout/preview', 'version=9.0.0'),
          context,
        )
      ).statusCode,
    ).toBe(404);
    expect((await handler(request('/api/templates', 'limit=1&limit=2'), context)).statusCode).toBe(
      400,
    );
    expect(
      (await handler(request('/api/templates', 'secret=do-not-log'), context)).statusCode,
    ).toBe(400);
    expect((await handler(request('/api/templates', '', 'POST'), context)).statusCode).toBe(405);
    expect((await handler(request('/api/unknown'), context)).statusCode).toBe(404);
  });
  it('returns 429 with Retry-After when the shared limiter refuses', async () => {
    const f = await setup();
    f.deny();
    const response = await f.handler(request(), context);
    expect(response.statusCode).toBe(429);
    expect(Number(response.headers?.['retry-after'])).toBeGreaterThan(0);
  });
  it('does not log prompts, paths, query data, headers or dependency errors', async () => {
    const f = await setup();
    f.send.mockRejectedValueOnce(new Error('private-secret@example.com'));
    const response = await f.handler(request(), context);
    expect(response.statusCode).toBe(500);
    await f.handler(request('/api/private-secret@example.com', 'token=do-not-log'), context);
    expect(JSON.stringify({ logs: f.log.mock.calls, response })).not.toMatch(
      /private-secret|do-not-log/,
    );
  });
  it('logs only the class of an unexpected error, so a 500 can be diagnosed', async () => {
    const f = await setup();
    f.send.mockRejectedValueOnce(
      Object.assign(new Error('User arn:aws:iam::1:role/x is not authorized: USERNAME#alice'), {
        name: 'AccessDeniedException',
      }),
    );
    const response = await f.handler(request(), context);
    expect(response.statusCode).toBe(500);
    expect(f.log).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 500, errorName: 'AccessDeniedException' }),
    );
    expect(JSON.stringify(f.log.mock.calls)).not.toMatch(/arn:aws|USERNAME#alice/);
  });
});

describe('API authentication on public reads', () => {
  it('does not fall back to anonymous reads when an invalid Authorization header is supplied', async () => {
    const f = await fixture();
    const { createGuard } = await import('@muse-recipes/auth/guard');
    const handler = createApiHandler({
      catalog: f.catalog,
      issuer: 'https://ohhana.ai',
      guard: () =>
        createGuard({
          issuer: 'https://ohhana.ai',
          signingKey: () => Promise.resolve('test-key-that-is-at-least-thirty-two-bytes'),
        }),
      log: () => {},
    });
    const event = request();
    event.headers.authorization = 'Basic invalid';
    const response = await handler(event, context);
    expect(response.statusCode).toBe(401);
    expect(response.headers?.['www-authenticate']).toContain(
      '/.well-known/oauth-protected-resource/api',
    );
    expect(f.send).not.toHaveBeenCalled();
  });
});
