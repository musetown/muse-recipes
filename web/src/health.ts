export type Check = { name: string; state: 'available' | 'degraded'; detail: string };
type Json = Record<string, unknown>;
export async function checkServices(
  origin: string,
  request: typeof fetch = fetch,
): Promise<Check[]> {
  const check = async (
    name: string,
    path: string,
    valid: (body: Json) => boolean,
    init: RequestInit = {},
  ): Promise<Check> => {
    try {
      const response = await request(new URL(path, origin), {
        ...init,
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error('unavailable');
      const body = (await response.json()) as Json;
      if (!body || !valid(body)) throw new Error('invalid_response');
      return { name, state: 'available', detail: 'Responded successfully to this check.' };
    } catch {
      return {
        name,
        state: 'degraded',
        detail:
          'Could not verify a successful response. The service or your connection may be unavailable.',
      };
    }
  };
  return Promise.all([
    check('Template catalog', '/api/templates?limit=1', (body) => Array.isArray(body.templates)),
    check(
      'Sign-in discovery',
      '/.well-known/oauth-authorization-server',
      (body) =>
        body.issuer === origin &&
        body.authorization_endpoint === `${origin}/api/auth/authorize` &&
        body.token_endpoint === `${origin}/api/auth/token`,
    ),
    check(
      'Muse connection',
      '/mcp',
      (body) => {
        const result = body.result as Json | undefined;
        return (
          body.jsonrpc === '2.0' &&
          body.id === 'health' &&
          !body.error &&
          result?.protocolVersion === '2025-06-18' &&
          !!result.serverInfo
        );
      },
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'health',
          method: 'initialize',
          params: {
            protocolVersion: '2025-06-18',
            capabilities: {},
            clientInfo: { name: 'muse-recipes-health', version: '1.0' },
          },
        }),
      },
    ),
  ]);
}
