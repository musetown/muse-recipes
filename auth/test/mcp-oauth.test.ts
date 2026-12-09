import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createGuard } from '../src/guard';
import { codeChallenge, newCodeVerifier } from '../src/lib/pkce';
import { startDynamo } from './support/dynamo';
import {
  Browser,
  GOOGLE_CLIENT_SECRET,
  GOOGLE_CODE,
  ISSUER,
  SAME_ORIGIN,
  SIGNING_KEY,
  type World,
  bodyOf,
  location,
  makeWorld,
} from './support/world';

let dynamo: Awaited<ReturnType<typeof startDynamo>>;
let world: World;

beforeAll(async () => {
  dynamo = await startDynamo();
});
afterAll(async () => {
  await dynamo.stop();
});
beforeEach(async () => {
  world = makeWorld(await dynamo.newStore());
});

const REDIRECT = 'https://muse.example/oauth/callback';
// On the world's clock, which tests move forward.
const guard = {
  verify: (token: string | undefined, resource: 'mcp' | 'api') =>
    createGuard({
      issuer: ISSUER,
      signingKey: () => Promise.resolve(SIGNING_KEY),
      now: () => world.deps.now(),
    }).verify(token, resource),
};

async function registerClient(metadata: Record<string, unknown> = {}) {
  const response = await world.call('POST', '/api/auth/register', {
    json: { client_name: 'Muse', redirect_uris: [REDIRECT], ...metadata },
  });
  return { response, clientId: String(bodyOf(response).client_id) };
}

function authorizeUrl(clientId: string, verifier: string, extra: Record<string, string> = {}) {
  return `/api/auth/authorize?${new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT,
    code_challenge: codeChallenge(verifier),
    code_challenge_method: 'S256',
    state: 'client-state-123',
    scope: 'recipes:read recipes:install',
    resource: `${ISSUER}/mcp`,
    ...extra,
  }).toString()}`;
}

/** Register → authorize → Google → consent. Returns the code the client receives. */
async function connect(options: { decision?: 'allow' | 'deny' } = {}) {
  const { clientId, response } = await registerClient();
  expect(response.status).toBe(201);
  const verifier = newCodeVerifier();
  const browser = new Browser();
  const toGoogle = await world.call('GET', authorizeUrl(clientId, verifier), { browser });
  expect(new URL(location(toGoogle)).searchParams.get('prompt')).toBe('select_account');
  const back = await world.call('GET', world.google.approve(location(toGoogle)), { browser });
  expect(location(back)).toBe(`${ISSUER}/connect.html`);

  const pending = await world.call('GET', '/api/auth/consent', { browser });
  const { csrf } = bodyOf(pending) as { csrf: string };
  const answer = await world.call('POST', '/api/auth/consent', {
    browser,
    headers: SAME_ORIGIN,
    json: { decision: options.decision ?? 'allow', csrf },
  });
  const redirectTo = new URL(String(bodyOf(answer).redirect_to));
  return {
    clientId,
    verifier,
    browser,
    pending,
    answer,
    redirectTo,
    code: redirectTo.searchParams.get('code') ?? '',
  };
}

const exchange = (
  clientId: string,
  code: string,
  verifier: string,
  extra: Record<string, string> = {},
) =>
  world.call('POST', '/api/auth/token', {
    form: {
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      code_verifier: verifier,
      redirect_uri: REDIRECT,
      ...extra,
    },
  });

const refresh = (clientId: string, refreshToken: string) =>
  world.call('POST', '/api/auth/token', {
    form: { grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken },
  });

describe('MCP authorization server', () => {
  describe('discovery', () => {
    it('publishes RFC 8414 server metadata with PKCE S256 and public clients only', async () => {
      const response = await world.call('GET', '/.well-known/oauth-authorization-server');
      expect(response.status).toBe(200);
      expect(response.headers['access-control-allow-origin']).toBe('*');
      expect(bodyOf(response)).toEqual({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/api/auth/authorize`,
        token_endpoint: `${ISSUER}/api/auth/token`,
        registration_endpoint: `${ISSUER}/api/auth/register`,
        revocation_endpoint: `${ISSUER}/api/auth/revoke`,
        scopes_supported: ['recipes:read', 'recipes:install', 'recipes:create', 'recipes:rate'],
        response_types_supported: ['code'],
        response_modes_supported: ['query'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
        revocation_endpoint_auth_methods_supported: ['none'],
        authorization_response_iss_parameter_supported: true,
      });
    });

    it('publishes RFC 9728 metadata for the MCP server (also at the root) and the API', async () => {
      for (const [path, resource] of [
        ['/.well-known/oauth-protected-resource/mcp', `${ISSUER}/mcp`],
        ['/.well-known/oauth-protected-resource', `${ISSUER}/mcp`],
        ['/.well-known/oauth-protected-resource/api', `${ISSUER}/api`],
      ]) {
        expect(bodyOf(await world.call('GET', path ?? ''))).toMatchObject({
          resource,
          authorization_servers: [ISSUER],
        });
      }
    });

    it('answers CORS preflights on the endpoints scripts call', async () => {
      for (const path of [
        '/api/auth/token',
        '/api/auth/register',
        '/.well-known/oauth-authorization-server',
      ]) {
        const response = await world.call('OPTIONS', path);
        expect(response.status).toBe(204);
        expect(response.headers['access-control-allow-origin']).toBe('*');
      }
      expect((await world.call('OPTIONS', '/api/auth/consent')).status).toBe(404);
    });
  });

  describe('dynamic client registration (RFC 7591)', () => {
    it('registers a public client with a random ID and no secret', async () => {
      const { response, clientId } = await registerClient();
      expect(response.status).toBe(201);
      expect(clientId).toMatch(/^mrc_[\w-]{22}$/);
      expect(bodyOf(response)).toMatchObject({
        client_name: 'Muse',
        redirect_uris: [REDIRECT],
        token_endpoint_auth_method: 'none',
      });
      expect(bodyOf(response)).not.toHaveProperty('client_secret');
    });

    it.each([
      ['no redirect URI', { redirect_uris: [] }],
      ['a javascript: URI', { redirect_uris: ['javascript:alert(1)'] }],
      ['plain http to another host', { redirect_uris: ['http://evil.example/cb'] }],
      ['a fragment', { redirect_uris: ['https://muse.example/cb#x'] }],
      ['a confidential client', { token_endpoint_auth_method: 'client_secret_basic' }],
      ['the implicit grant', { grant_types: ['implicit'] }],
      ['a token response type', { response_types: ['token'] }],
    ])('refuses %s', async (_what, metadata) => {
      const { response } = await registerClient(metadata);
      expect(response.status).toBe(400);
      expect(bodyOf(response).error).toMatch(/^invalid_(redirect_uri|client_metadata)$/);
    });

    it('accepts a loopback redirect, and later any port on it (RFC 8252)', async () => {
      const { clientId } = await registerClient({ redirect_uris: ['http://127.0.0.1/callback'] });
      const response = await world.call(
        'GET',
        authorizeUrl(clientId, newCodeVerifier(), {
          redirect_uri: 'http://127.0.0.1:53682/callback',
        }),
        { browser: new Browser() },
      );
      expect(location(response)).toMatch(/^https:\/\/accounts\.google\.com\//);
    });

    it('strips control and format characters from the name it will show the user', async () => {
      const { response } = await registerClient({ client_name: 'Mu‮se\u0000 ' });
      expect(bodyOf(response).client_name).toBe('Muse');
    });
  });

  describe('authorize', () => {
    it('shows an error page, never a redirect, for an unknown client or unregistered redirect URI', async () => {
      const verifier = newCodeVerifier();
      const unknown = await world.call('GET', authorizeUrl('mrc_nobody', verifier));
      expect(location(unknown)).toBe(`${ISSUER}/connect.html?error=unknown_client`);

      const { clientId } = await registerClient();
      const elsewhere = await world.call(
        'GET',
        authorizeUrl(clientId, verifier, { redirect_uri: 'https://evil.example/cb' }),
      );
      expect(location(elsewhere)).toBe(`${ISSUER}/connect.html?error=invalid_request`);
    });

    it.each([
      ['no PKCE', { code_challenge: '' }, 'invalid_request'],
      ['PKCE plain', { code_challenge_method: 'plain' }, 'invalid_request'],
      ['an unknown scope', { scope: 'recipes:read admin:everything' }, 'invalid_scope'],
      ['another resource', { resource: 'https://evil.example/mcp' }, 'invalid_target'],
      ['the implicit flow', { response_type: 'token' }, 'unsupported_response_type'],
    ])('sends %s back to the client as an OAuth error', async (_what, extra, error) => {
      const { clientId } = await registerClient();
      const response = await world.call('GET', authorizeUrl(clientId, newCodeVerifier(), extra));
      const url = new URL(location(response));
      expect(url.origin + url.pathname).toBe(REDIRECT);
      expect(url.searchParams.get('error')).toBe(error);
      expect(url.searchParams.get('state')).toBe('client-state-123');
      expect(url.searchParams.get('iss')).toBe(ISSUER);
    });
  });

  describe('consent', () => {
    it('shows the user who is asking, where they will be sent, and for what', async () => {
      const { pending } = await connect();
      expect(bodyOf(pending)).toMatchObject({
        client: { name: 'Muse', redirect_host: 'muse.example', on_this_device: false },
        scopes: ['recipes:read', 'recipes:install'],
        user: { name: 'Ada', email: 'ada@example.com' },
      });
    });

    it('allow: redirects to the client with a code, its state, and our issuer', async () => {
      const { redirectTo, code, answer } = await connect();
      expect(redirectTo.origin + redirectTo.pathname).toBe(REDIRECT);
      expect(code).toMatch(/^[\w-]{43}$/);
      expect(redirectTo.searchParams.get('state')).toBe('client-state-123');
      expect(redirectTo.searchParams.get('iss')).toBe(ISSUER);
      expect(answer.cookies).toEqual([expect.stringMatching(/^__Secure-mr_consent=; Max-Age=0/)]);
    });

    it('deny: redirects with access_denied and no code', async () => {
      const { redirectTo } = await connect({ decision: 'deny' });
      expect(redirectTo.searchParams.get('error')).toBe('access_denied');
      expect(redirectTo.searchParams.has('code')).toBe(false);
    });

    it('refuses an answer from another origin or without the page’s CSRF value', async () => {
      const { clientId } = await registerClient();
      const browser = new Browser();
      const toGoogle = await world.call('GET', authorizeUrl(clientId, newCodeVerifier()), {
        browser,
      });
      await world.call('GET', world.google.approve(location(toGoogle)), { browser });
      const { csrf } = bodyOf(await world.call('GET', '/api/auth/consent', { browser })) as {
        csrf: string;
      };

      const crossSite = await world.call('POST', '/api/auth/consent', {
        browser,
        headers: { origin: 'https://evil.example' },
        json: { decision: 'allow', csrf },
      });
      expect(crossSite.status).toBe(403);
      const noCsrf = await world.call('POST', '/api/auth/consent', {
        browser,
        headers: SAME_ORIGIN,
        json: { decision: 'allow', csrf: 'guess' },
      });
      expect(noCsrf.status).toBe(400);
    });
  });

  describe('token endpoint', () => {
    it('exchanges the code (with the PKCE verifier) for an MCP access token and a refresh token', async () => {
      const { clientId, code, verifier } = await connect();
      const response = await exchange(clientId, code, verifier, { resource: `${ISSUER}/mcp` });
      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      const tokens = bodyOf(response) as Record<string, string | number>;
      expect(tokens).toMatchObject({
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'recipes:read recipes:install',
      });

      const principal = await guard.verify(String(tokens.access_token), 'mcp');
      expect(principal).toMatchObject({
        sub: '100000000000000000001',
        role: 'user',
        clientId,
        scopes: ['recipes:read', 'recipes:install'],
      });
      // Issued for the MCP server, so the API will not take it.
      await expect(guard.verify(String(tokens.access_token), 'api')).rejects.toThrow();
    });

    it('refuses a wrong verifier, a wrong redirect URI, another client, and an expired code', async () => {
      const cases: [string, (c: Awaited<ReturnType<typeof connect>>) => Promise<unknown>][] = [
        ['verifier', (c) => exchange(c.clientId, c.code, newCodeVerifier())],
        [
          'redirect',
          (c) =>
            exchange(c.clientId, c.code, c.verifier, {
              redirect_uri: 'https://muse.example/other',
            }),
        ],
        ['client', async (c) => exchange((await registerClient()).clientId, c.code, c.verifier)],
        [
          'expired',
          (c) => {
            world.advance(121);
            return exchange(c.clientId, c.code, c.verifier);
          },
        ],
      ];
      for (const [what, attempt] of cases) {
        const c = await connect();
        const response = (await attempt(c)) as { status: number; body: string };
        expect(response.status, what).toBe(400);
        expect(JSON.parse(response.body), what).toMatchObject({ error: 'invalid_grant' });
      }
    });

    it('accepts a code once; a replay is refused and ends the session the first use started', async () => {
      const { clientId, code, verifier } = await connect();
      const first = bodyOf(await exchange(clientId, code, verifier)) as Record<string, string>;
      const replay = await exchange(clientId, code, verifier);
      expect(replay.status).toBe(400);
      expect(world.logs).toContainEqual(
        expect.objectContaining({ level: 'warn', event: 'auth.code.replayed' }),
      );
      expect((await refresh(clientId, String(first.refresh_token))).status).toBe(400);
    });

    it('lets exactly one of two simultaneous exchanges of a code through', async () => {
      const { clientId, code, verifier } = await connect();
      const results = await Promise.all([
        exchange(clientId, code, verifier),
        exchange(clientId, code, verifier),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    });

    it('rotates refresh tokens; replaying an old one revokes the whole session', async () => {
      const { clientId, code, verifier } = await connect();
      const first = bodyOf(await exchange(clientId, code, verifier)) as Record<string, string>;
      world.advance(3600);

      const second = await refresh(clientId, String(first.refresh_token));
      expect(second.status).toBe(200);
      const rotated = bodyOf(second) as Record<string, string>;
      expect(rotated.refresh_token).not.toBe(first.refresh_token);
      expect((await guard.verify(rotated.access_token, 'mcp')).sub).toBe('100000000000000000001');

      expect((await refresh(clientId, String(first.refresh_token))).status).toBe(400);
      // The newest token died with the session.
      expect((await refresh(clientId, String(rotated.refresh_token))).status).toBe(400);
    });

    it('puts a role change into the next access token at refresh', async () => {
      const { clientId, code, verifier } = await connect();
      const first = bodyOf(await exchange(clientId, code, verifier)) as Record<string, string>;
      await dynamo.setRole(world.store, '100000000000000000001', 'admin');
      const next = bodyOf(await refresh(clientId, String(first.refresh_token))) as Record<
        string,
        string
      >;
      expect((await guard.verify(next.access_token, 'mcp')).role).toBe('admin');
    });

    it('does not let public session IDs revoke a session with a fabricated refresh token', async () => {
      const { clientId, code, verifier } = await connect();
      const first = bodyOf(await exchange(clientId, code, verifier)) as Record<string, string>;
      const parts = String(first.refresh_token).split('.');
      parts[3] = 'fabricated-proof';
      parts[4] = 'fabricated-secret';
      const forged = parts.join('.');
      expect((await refresh(clientId, forged)).status).toBe(400);
      expect(
        (
          await world.call('POST', '/api/auth/revoke', {
            form: { token: forged, client_id: clientId },
          })
        ).status,
      ).toBe(200);
      expect((await refresh(clientId, String(first.refresh_token))).status).toBe(200);
    });

    it('does not log personal data embedded in refused refresh token identifiers', async () => {
      const secret = 'private-person@example.com';
      const encoded = Buffer.from(secret).toString('base64url');
      await refresh('unknown-client', `mrr.${encoded}.untrusted-session.proof.secret`);
      expect(JSON.stringify(world.logs)).not.toContain(secret);
    });

    it('refuses a refresh token presented by another client', async () => {
      const { clientId, code, verifier } = await connect();
      const first = bodyOf(await exchange(clientId, code, verifier)) as Record<string, string>;
      const other = (await registerClient()).clientId;
      expect((await refresh(other, String(first.refresh_token))).status).toBe(400);
      expect((await refresh(clientId, String(first.refresh_token))).status).toBe(200);
    });

    it('refuses other grants and non-form bodies', async () => {
      const password = await world.call('POST', '/api/auth/token', {
        form: { grant_type: 'password', client_id: 'x', username: 'a', password: 'b' },
      });
      expect(bodyOf(password).error).toBe('unsupported_grant_type');
      const asJson = await world.call('POST', '/api/auth/token', {
        json: { grant_type: 'refresh_token' },
      });
      expect(bodyOf(asJson).error).toBe('invalid_request');
    });
  });

  it('revocation (RFC 7009) ends the session and answers 200 either way', async () => {
    const { clientId, code, verifier } = await connect();
    const tokens = bodyOf(await exchange(clientId, code, verifier)) as Record<string, string>;
    const revoked = await world.call('POST', '/api/auth/revoke', {
      form: { token: String(tokens.refresh_token), client_id: clientId },
    });
    expect(revoked.status).toBe(200);
    expect((await refresh(clientId, String(tokens.refresh_token))).status).toBe(400);
    const nonsense = await world.call('POST', '/api/auth/revoke', {
      form: { token: 'not-a-token' },
    });
    expect(nonsense.status).toBe(200);

    // A resource that checks the table sees the revocation at once.
    const current = createGuard({
      issuer: ISSUER,
      signingKey: () => Promise.resolve(SIGNING_KEY),
      current: world.store,
    });
    await expect(current.verifyCurrent(tokens.access_token, 'mcp')).rejects.toMatchObject({
      status: 401,
    });
  });

  it('never writes a token, code, secret, cookie, email or name to the log', async () => {
    const { clientId, code, verifier, browser } = await connect();
    const tokens = bodyOf(await exchange(clientId, code, verifier)) as Record<string, string>;
    await refresh(clientId, String(tokens.refresh_token));
    await refresh(clientId, String(tokens.refresh_token)); // reuse, logged as a warning
    world.google.failure = {
      status: 400,
      body: { error: 'invalid_grant', error_description: `bad ${GOOGLE_CODE}` },
    };
    await world.call(
      'GET',
      world.google.approve(location(await world.call('GET', '/api/auth/login', { browser }))),
      { browser },
    );

    const logged = JSON.stringify(world.logs);
    expect(world.logs.length).toBeGreaterThan(10);
    for (const secret of [
      SIGNING_KEY,
      GOOGLE_CLIENT_SECRET,
      GOOGLE_CODE,
      code,
      verifier,
      String(tokens.access_token),
      String(tokens.refresh_token),
      String(tokens.refresh_token).split('.')[3],
      'ada@example.com',
      'Ada',
      ...Object.values(browser.cookies),
    ].filter(Boolean)) {
      expect(logged).not.toContain(secret);
    }
  });
});
