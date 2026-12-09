import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createGuard } from '../src/guard';
import { safeReturnPath } from '../src/routes/web';
import { startDynamo } from './support/dynamo';
import {
  Browser,
  COOKIES,
  GOOGLE_CLIENT_ID,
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

/** Clicks "Sign in with Google", signs in at (fake) Google, and follows the redirect back. */
async function signIn(browser: Browser, returnTo = '/browse') {
  const start = await world.call(
    'GET',
    `/api/auth/login?return_to=${encodeURIComponent(returnTo)}`,
    {
      browser,
    },
  );
  const callback = world.google.approve(location(start));
  return { start, end: await world.call('GET', callback, { browser }) };
}

describe('web sign-in with Google', () => {
  it('sends the browser to Google with PKCE, a nonce, state, and openid email profile only', async () => {
    const start = await world.call('GET', '/api/auth/login', { browser: new Browser() });
    expect(start.status).toBe(302);
    const url = new URL(location(start));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: GOOGLE_CLIENT_ID,
      redirect_uri: `${ISSUER}/api/auth/google/callback`,
      response_type: 'code',
      scope: 'openid email profile',
      code_challenge_method: 'S256',
    });
    expect(url.searchParams.get('code_challenge')).toMatch(/^[\w-]{43}$/);
    expect(url.searchParams.get('state')).toMatch(/^[\w-]{43}$/);
    expect(url.searchParams.get('nonce')).toMatch(/^[\w-]{43}$/);
    // The verifier never leaves us: it is not in the URL Google sees.
    expect(start.cookies).toEqual([
      expect.stringMatching(
        /^__Host-mr_tx=.+; Max-Age=600; Path=\/; Secure; HttpOnly; SameSite=Lax$/,
      ),
    ]);
  });

  it('creates the user on first sign-in, sets the session cookies, and lands on return_to', async () => {
    const browser = new Browser();
    const { end } = await signIn(browser, '/recipe/apartment-gym-workout');

    expect(end.status).toBe(302);
    expect(location(end)).toBe(`${ISSUER}/recipe/apartment-gym-workout`);
    expect(end.cookies).toEqual([
      '__Host-mr_tx=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax',
      expect.stringMatching(
        /^__Host-mr_at=[\w-]+\.[\w-]+\.[\w-]+; Max-Age=3600; Path=\/; Secure; HttpOnly; SameSite=Lax$/,
      ),
      expect.stringMatching(
        /^__Secure-mr_rt=mrr\.[\w.-]+; Max-Age=7776000; Path=\/api\/auth; Secure; HttpOnly; SameSite=Strict$/,
      ),
    ]);
    expect(Object.keys(browser.cookies).sort()).toEqual([COOKIES.access, COOKIES.refresh].sort());

    const user = await world.deps.store.getUser('100000000000000000001');
    expect(user).toMatchObject({
      sub: '100000000000000000001',
      email: 'ada@example.com',
      name: 'Ada',
      role: 'user',
    });
    expect(user?.createdAt).toBe(user?.lastSeenAt);

    // Google's client secret went to Google's token endpoint, and the verifier with it.
    expect(world.google.requests).toHaveLength(1);
    expect(world.google.requests[0]?.get('grant_type')).toBe('authorization_code');
  });

  it('issues an access token for the API with every scope and the stored role', async () => {
    const browser = new Browser();
    await signIn(browser);
    const guard = createGuard({ issuer: ISSUER, signingKey: () => Promise.resolve(SIGNING_KEY) });
    const principal = await guard.verify(browser.cookies[COOKIES.access], 'api');
    expect(principal).toMatchObject({
      sub: '100000000000000000001',
      role: 'user',
      clientId: 'web',
      scopes: ['recipes:read', 'recipes:install', 'recipes:create', 'recipes:rate'],
    });
    await expect(guard.verify(browser.cookies[COOKIES.access], 'mcp')).rejects.toThrow();
  });

  it('keeps the role and created date on a later sign-in, and refreshes what Google says', async () => {
    await signIn(new Browser());
    const first = await world.deps.store.getUser('100000000000000000001');
    // Yash makes this account a reviewer in the table; Google knows nothing of roles.
    await dynamo.setRole(world.store, '100000000000000000001', 'reviewer');
    world.advance(60);
    world.google.user = {
      ...world.google.user,
      name: 'Ada L.',
      picture: 'https://lh3.googleusercontent.com/a/x',
    };
    await signIn(new Browser());

    const second = await world.deps.store.getUser('100000000000000000001');
    expect(second).toMatchObject({
      role: 'reviewer',
      name: 'Ada L.',
      picture: 'https://lh3.googleusercontent.com/a/x',
      createdAt: first?.createdAt,
    });
    expect(second?.lastSeenAt).not.toBe(first?.lastSeenAt);
  });

  it('GET /session says who is signed in, and 401 once signed out', async () => {
    const browser = new Browser();
    await signIn(browser);
    const me = await world.call('GET', '/api/auth/session', { browser });
    expect(me.status).toBe(200);
    expect(bodyOf(me)).toMatchObject({
      user: { id: '100000000000000000001', name: 'Ada', email: 'ada@example.com', role: 'user' },
    });

    const accessCookie = browser.cookies[COOKIES.access] ?? '';
    const out = await world.call('POST', '/api/auth/logout', { browser, headers: SAME_ORIGIN });
    expect(out.status).toBe(204);
    expect(browser.cookies).toEqual({});
    // Even with the old access cookie kept back, the session is over.
    const after = await world.call('GET', '/api/auth/session', {
      headers: { authorization: `Bearer ${accessCookie}` },
    });
    expect(after.status).toBe(401);
  });

  it('rotates the refresh cookie, and ends the session when an old one comes back', async () => {
    const browser = new Browser();
    await signIn(browser);
    const stolen = { ...browser.cookies };

    world.advance(3700);
    const refreshed = await world.call('POST', '/api/auth/refresh', {
      browser,
      headers: SAME_ORIGIN,
    });
    expect(refreshed.status).toBe(200);
    expect(browser.cookies[COOKIES.refresh]).not.toBe(stolen[COOKIES.refresh]);
    expect((await world.call('GET', '/api/auth/session', { browser })).status).toBe(200);

    // Someone replays the cookie they copied before the rotation.
    const thief = new Browser();
    thief.cookies = stolen;
    const replay = await world.call('POST', '/api/auth/refresh', {
      browser: thief,
      headers: SAME_ORIGIN,
    });
    expect(replay.status).toBe(401);
    expect(world.logs).toContainEqual(
      expect.objectContaining({ level: 'warn', event: 'auth.refresh.refused', reason: 'reuse' }),
    );
    // The rightful browser is signed out too: one of the two is not who they say.
    const rightful = await world.call('POST', '/api/auth/refresh', {
      browser,
      headers: SAME_ORIGIN,
    });
    expect(rightful.status).toBe(401);
  });

  it('refuses a refresh token unused for 90 days', async () => {
    const browser = new Browser();
    await signIn(browser);
    world.advance(90 * 24 * 60 * 60);
    expect(
      (await world.call('POST', '/api/auth/refresh', { browser, headers: SAME_ORIGIN })).status,
    ).toBe(401);
  });

  it('refuses refresh and logout from another origin', async () => {
    const browser = new Browser();
    await signIn(browser);
    for (const path of ['/api/auth/refresh', '/api/auth/logout']) {
      const response = await world.call('POST', path, {
        browser,
        headers: { origin: 'https://evil.example' },
      });
      expect(response.status).toBe(403);
    }
    expect((await world.call('GET', '/api/auth/session', { browser })).status).toBe(200);
  });

  describe('callback failures', () => {
    it('refuses a callback whose state does not match the cookie', async () => {
      const browser = new Browser();
      const start = await world.call('GET', '/api/auth/login', { browser });
      const forged = world.google.approve(location(start), { state: 'x'.repeat(43) });
      const end = await world.call('GET', forged, { browser });
      expect(location(end)).toBe(`${ISSUER}/connect.html?error=sign_in_expired`);
      expect(world.google.requests).toHaveLength(0);
      expect(browser.cookies).toEqual({});
    });

    it('refuses a callback with no transaction cookie (another browser, or expired)', async () => {
      const start = await world.call('GET', '/api/auth/login', { browser: new Browser() });
      const end = await world.call('GET', world.google.approve(location(start)), {
        browser: new Browser(),
      });
      expect(location(end)).toBe(`${ISSUER}/connect.html?error=sign_in_expired`);

      const slow = new Browser();
      const again = await world.call('GET', '/api/auth/login', { browser: slow });
      world.advance(601);
      const late = await world.call('GET', world.google.approve(location(again)), {
        browser: slow,
      });
      expect(location(late)).toBe(`${ISSUER}/connect.html?error=sign_in_expired`);
    });

    it('shows "cancelled" when the user backs out at Google', async () => {
      const browser = new Browser();
      const start = await world.call('GET', '/api/auth/login', { browser });
      const state = new URL(location(start)).searchParams.get('state') ?? '';
      const end = await world.call(
        'GET',
        `/api/auth/google/callback?error=access_denied&state=${state}`,
        {
          browser,
        },
      );
      expect(location(end)).toBe(`${ISSUER}/connect.html?error=sign_in_cancelled`);
    });

    it.each([
      ['audience', { aud: 'someone-elses-client.apps.googleusercontent.com' }, 'sign_in_failed'],
      ['authorized party', { azp: 'another-client' }, 'sign_in_failed'],
      ['issuer', { iss: 'https://evil.example' }, 'sign_in_failed'],
      ['nonce', { nonce: 'replayed-from-another-sign-in' }, 'sign_in_failed'],
      ['expiry', { exp: 1 }, 'sign_in_failed'],
      ['unverified email', { email_verified: false }, 'email_unverified'],
    ])('refuses an ID token with the wrong %s', async (_what, claims, error) => {
      world.google.claims = claims;
      const browser = new Browser();
      const { end } = await signIn(browser);
      expect(location(end)).toBe(`${ISSUER}/connect.html?error=${error}`);
      expect(browser.cookies).toEqual({});
      expect(await world.deps.store.getUser('100000000000000000001')).toBeUndefined();
    });

    it('shows "failed" when Google refuses the code, logging only its HTTP status', async () => {
      world.google.failure = {
        status: 400,
        body: { error: 'invalid_grant', error_description: 'Malformed auth code.' },
      };
      const { end } = await signIn(new Browser());
      expect(location(end)).toBe(`${ISSUER}/connect.html?error=sign_in_failed`);
      expect(world.logs).toContainEqual({
        level: 'warn',
        event: 'auth.google.refused',
        reason: 'exchange_failed',
        detail: 'status 400',
      });
    });
  });

  it('only ever returns to a path on this site', () => {
    expect(safeReturnPath('/browse?q=gym')).toBe('/browse?q=gym');
    for (const evil of [
      null,
      '',
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      '/x\\y',
      'browse',
    ]) {
      expect(safeReturnPath(evil)).toBe('/');
    }
  });
});
