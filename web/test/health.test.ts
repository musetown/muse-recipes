import { describe, expect, it, vi } from 'vitest';
import { checkServices } from '../src/health';
import { renderPage } from '../site/render';
const origin = 'https://health.example';
const request = () =>
  vi.fn((url: URL | RequestInfo) => {
    const path = new URL(url instanceof Request ? url.url : url).pathname;
    return Promise.resolve(
      Response.json(
        path.startsWith('/api/templates')
          ? { templates: [] }
          : path.startsWith('/.well-known')
            ? {
                issuer: origin,
                authorization_endpoint: `${origin}/api/auth/authorize`,
                token_endpoint: `${origin}/api/auth/token`,
              }
            : {
                jsonrpc: '2.0',
                id: 'health',
                result: { protocolVersion: '2025-06-18', serverInfo: { name: 'Muse' } },
              },
      ),
    );
  });
describe('status checks', () => {
  it('checks the real public catalog, OAuth discovery and MCP initialize, accepting honest empty catalogs', async () => {
    const fetch = request();
    expect((await checkServices(origin, fetch)).every((c) => c.state === 'available')).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it('does not call failed, malformed or mismatched responses healthy', async () => {
    for (const fetch of [
      vi.fn().mockRejectedValue(new Error('network')),
      vi.fn().mockResolvedValue(new Response('oops')),
      vi.fn().mockResolvedValue(Response.json({}, { status: 503 })),
      vi.fn().mockImplementation(() => Promise.resolve(Response.json({}))),
    ])
      expect((await checkServices(origin, fetch)).every((c) => c.state === 'degraded')).toBe(true);
  });
  it('has no pre-rendered healthy claims and provides clear limits without a takedown email', () => {
    const html = renderPage('/status', { source: 'api', entries: [] });
    expect(html).toContain('Live checks have not run yet');
    expect(html).toContain('JavaScript is required');
    expect(html).toContain('They do not sign in to Google');
    expect(html).not.toContain('href="/report"');
    expect(html).toContain('ask Muse to send feedback through the Ohhana skill');
    expect(html).not.toContain('mailto:takedown@');
    expect(html).not.toContain('Live checks pending deployment');
  });
});
