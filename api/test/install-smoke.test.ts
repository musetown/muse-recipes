import { describe, expect, it, vi } from 'vitest';
import { verifyInstallBoundary } from '../../scripts/install-smoke';

const urlOf = (input: Parameters<typeof fetch>[0]) =>
  input instanceof Request ? input.url : input.toString();
function fixture(listed = false) {
  const log = vi.fn<(message: string) => void>();
  const request = vi.fn<typeof fetch>((input) => {
    const path = new URL(urlOf(input)).pathname;
    if (path === '/api/templates')
      return Promise.resolve(
        Response.json({ templates: listed ? [{ slug: 'example', version: '1.0.0' }] : [] }),
      );
    if (path.endsWith('/preview'))
      return Promise.resolve(
        Response.json({ slug: 'example', short_id: 'N5_XMpYDRX6vG2ueFgBf7A' }),
      );
    if (path.startsWith('/recipe/')) return Promise.resolve(new Response('', { status: 404 }));
    if (path.startsWith('/s/'))
      return Promise.resolve(
        new Response(
          '<link rel="canonical" href="https://example.test/s/N5_XMpYDRX6vG2ueFgBf7A"><h1>Example</h1>',
        ),
      );
    return Promise.resolve(
      Response.json(
        { error: 'missing_token' },
        {
          status: 401,
          headers: {
            'www-authenticate':
              'Bearer resource_metadata="https://example.test/.well-known/oauth-protected-resource/mcp"',
          },
        },
      ),
    );
  });
  return { request, log };
}

describe('public install smoke', () => {
  it('accepts an empty listed catalog but still checks every anonymous content gate', async () => {
    const { request, log } = fixture();
    await verifyInstallBoundary('https://example.test', request, log);
    expect(log).toHaveBeenCalledWith(
      'SKIP Public template preview and recipe page: no listed templates',
    );
    expect(request).toHaveBeenCalledTimes(7); // catalog, four HTTP gates, two MCP tools
    expect(request.mock.calls.some(([url]) => urlOf(url).includes('/recipe/'))).toBe(false);
    const calls = request.mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(calls.map(([, init]) => init?.body)).toEqual([
      expect.stringContaining('"name":"get_template"'),
      expect.stringContaining('"name":"use_template"'),
    ]);
    expect(log).toHaveBeenCalledWith('PASS Anonymous template/download/MCP access challenges');
  });

  it('also verifies preview JSON and recipe HTML when a listed template exists', async () => {
    const { request, log } = fixture(true);
    await verifyInstallBoundary('https://example.test', request, log);
    expect(request).toHaveBeenCalledTimes(10);
    expect(log).toHaveBeenCalledWith('PASS Public template preview and recipe page');
    expect(log.mock.calls.some(([message]) => message.startsWith('SKIP'))).toBe(false);
  });

  it('does not turn an unavailable or malformed catalog into an empty-catalog pass', async () => {
    for (const response of [
      Response.json({ templates: [] }, { status: 503 }),
      Response.json({ error: 'bad' }),
    ]) {
      const { request, log } = fixture();
      request.mockResolvedValueOnce(response);
      await expect(verifyInstallBoundary('https://example.test', request, log)).rejects.toThrow(
        'Public discovery failed',
      );
      expect(request).toHaveBeenCalledTimes(1);
    }
  });

  it('names an anonymously accessible content endpoint even when the catalog is empty', async () => {
    const { request, log } = fixture();
    request
      .mockResolvedValueOnce(Response.json({ templates: [] }))
      .mockResolvedValueOnce(Response.json({ master_prompt: 'leak' }));
    await expect(verifyInstallBoundary('https://example.test', request, log)).rejects.toThrow(
      'Anonymous content access must challenge: /api/templates/smoke-boundary-check (HTTP 200)',
    );
  });

  it('still rejects full instructions in a public preview', async () => {
    const { request, log } = fixture(true);
    request
      .mockResolvedValueOnce(Response.json({ templates: [{ slug: 'example', version: '1.0.0' }] }))
      .mockResolvedValueOnce(Response.json({ master_prompt: 'leak' }));
    await expect(verifyInstallBoundary('https://example.test', request, log)).rejects.toThrow(
      'Public preview failed',
    );
  });

  it('rejects a remapped challenge header instead of hiding the delivery configuration bug', async () => {
    const { request, log } = fixture();
    const normal = request.getMockImplementation()!;
    request.mockImplementation((input, init) =>
      urlOf(input).includes('/assets/')
        ? Promise.resolve(
            Response.json(
              { error: 'missing_token' },
              {
                status: 401,
                headers: {
                  'x-amzn-remapped-www-authenticate':
                    'Bearer resource_metadata="https://example.test/metadata"',
                },
              },
            ),
          )
        : normal(input, init),
    );
    await expect(verifyInstallBoundary('https://example.test', request, log)).rejects.toThrow(
      'Anonymous content access must challenge: /assets/templates/smoke-boundary-check/0.0.0/bundle.mrec (HTTP 401)',
    );
  });
});
