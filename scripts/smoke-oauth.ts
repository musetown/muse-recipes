import { createServer } from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
/** Human Google sign-in + consent, using real public-client PKCE; no password,
 * signing keys, seeded users or browser session cookies are accepted. */
export async function signIn(
  origin: string,
  resource: 'api' | 'mcp',
  label: string,
): Promise<string> {
  const verifier = randomBytes(32).toString('base64url'),
    state = randomBytes(32).toString('base64url');
  let resolveCode!: (code: string) => void, rejectCode!: (error: Error) => void;
  const code = new Promise<string>((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });
  // Attach early so a timeout during registration cannot become unhandled.
  void code.catch(() => undefined);
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (
      url.pathname !== '/callback' ||
      url.searchParams.get('state') !== state ||
      !url.searchParams.get('code')
    ) {
      response.writeHead(400).end('Invalid callback');
      return;
    }
    response
      .writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' })
      .end('Sign-in received. Return to the smoke script.');
    resolveCode(url.searchParams.get('code')!);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No loopback listener');
  const redirect = `http://127.0.0.1:${address.port}/callback`;
  const timeout = setTimeout(
    () => rejectCode(new Error('Sign-in timed out after 10 minutes')),
    600000,
  );
  try {
    const registration = await fetch(`${origin}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: `Muse Recipes conductor smoke (${label})`,
        redirect_uris: [redirect],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    const client = (await registration.json()) as { client_id?: string };
    if (!registration.ok || !client.client_id) throw new Error('Client registration failed');
    const authorize = new URL('/api/auth/authorize', origin);
    authorize.search = new URLSearchParams({
      client_id: client.client_id,
      redirect_uri: redirect,
      response_type: 'code',
      scope: 'recipes:read recipes:create recipes:install recipes:rate',
      resource: `${origin}/${resource}`,
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    }).toString();
    console.log(`Sign in as ${label} and consent in your browser:\n${authorize.href}`);
    const exchange = await fetch(`${origin}/api/auth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: client.client_id,
        redirect_uri: redirect,
        code: await code,
        code_verifier: verifier,
        resource: `${origin}/${resource}`,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    const result = (await exchange.json()) as { access_token?: string };
    if (!exchange.ok || !result.access_token) throw new Error('Token exchange failed');
    return result.access_token; // Held in memory only; never log credentials.
  } finally {
    clearTimeout(timeout);
    server.closeAllConnections();
    server.close();
  }
}
