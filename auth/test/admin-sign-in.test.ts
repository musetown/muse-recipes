import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { adminOrigin } from '../src/config';
import { startDynamo } from './support/dynamo';
import { Browser, COOKIES, ISSUER, type World, bodyOf, location, makeWorld } from './support/world';

const ADMIN = 'https://admin.ohhana.ai';
const SUB = '100000000000000000001';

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

/** A browser's cookies for the site. The admin host's cookies are a separate jar. */
async function signedInOnSite() {
  const site = new Browser();
  const start = await world.call('GET', '/api/auth/login', { browser: site });
  await world.call('GET', world.google.approve(location(start)), { browser: site });
  return site;
}

/** Steps 1 and 2: the admin host remembers a state, the site answers for its session. */
async function begin(site: Browser) {
  const admin = new Browser();
  const login = await world.call('GET', '/api/auth/admin/login', { browser: admin });
  const grant = await world.call('GET', location(login), { browser: site });
  return { admin, login, grant };
}

describe('admin console sign-in', () => {
  it('derives the admin origin from the issuer', () => {
    expect(adminOrigin(ISSUER)).toBe(ADMIN);
  });

  it('gives an admin a session of its own on the admin host', async () => {
    const site = await signedInOnSite();
    await dynamo.setRole(world.store, SUB, 'admin');
    const { admin, login, grant } = await begin(site);

    expect(login.status).toBe(302);
    expect(location(login)).toMatch(
      new RegExp(`^${ISSUER}/api/auth/admin/grant\\?state=[\\w-]{43}$`),
    );
    expect(login.cookies).toEqual([
      expect.stringMatching(
        /^__Host-mr_adm=.+; Max-Age=600; Path=\/; Secure; HttpOnly; SameSite=Lax$/,
      ),
    ]);
    expect(location(grant)).toMatch(new RegExp(`^${ADMIN}/api/auth/admin/callback\\?grant=`));
    expect(grant.cookies).toEqual([]);

    const end = await world.call('GET', location(grant), { browser: admin });
    expect(end.status).toBe(302);
    expect(location(end)).toBe(`${ADMIN}/`);
    expect(admin.cookies[COOKIES.adminState]).toBeUndefined();
    expect(admin.cookies[COOKIES.access]).toBeTruthy();
    // A separate session: signing out of one host leaves the other alone.
    expect(admin.cookies[COOKIES.refresh]).not.toBe(site.cookies[COOKIES.refresh]);

    const session = await world.call('GET', '/api/auth/session', { browser: admin });
    expect(bodyOf(session).user).toMatchObject({ id: SUB, role: 'admin' });

    // The console's own pages may refresh and sign out.
    const refreshed = await world.call('POST', '/api/auth/refresh', {
      browser: admin,
      headers: { origin: ADMIN },
    });
    expect(refreshed.status).toBe(200);
    const out = await world.call('POST', '/api/auth/logout', {
      browser: admin,
      headers: { origin: ADMIN },
    });
    expect(out.status).toBe(204);
    expect((await world.call('GET', '/api/auth/session', { browser: site })).status).toBe(200);
  });

  it('gives a signed-in user who is not an admin nothing', async () => {
    const site = await signedInOnSite();
    for (const role of ['user', 'reviewer'] as const) {
      await dynamo.setRole(world.store, SUB, role);
      const { admin, grant } = await begin(site);
      expect(location(grant)).toBe(`${ADMIN}/?sign_in=forbidden`);
      expect(admin.cookies[COOKIES.access]).toBeUndefined();
    }
    expect(world.logs.some((entry) => entry.event === 'auth.admin.refused')).toBe(true);
  });

  it('sends a browser with no site session to Google and back to the grant', async () => {
    const site = new Browser();
    const { grant } = await begin(site);
    const next = new URL(location(grant));
    expect(next.origin + next.pathname).toBe(`${ISSUER}/api/auth/login`);
    expect(next.searchParams.get('return_to')).toMatch(
      /^\/api\/auth\/admin\/grant\?state=[\w-]{43}$/,
    );

    // Google, then straight back to the grant, now signed in.
    const google = await world.call('GET', location(grant), { browser: site });
    const back = await world.call('GET', world.google.approve(location(google)), {
      browser: site,
    });
    expect(location(back)).toMatch(new RegExp(`^${ISSUER}/api/auth/admin/grant\\?state=`));
    // Not an admin: still nothing.
    expect(location(await world.call('GET', location(back), { browser: site }))).toBe(
      `${ADMIN}/?sign_in=forbidden`,
    );
  });

  it('refuses a grant in a browser that did not start the sign-in', async () => {
    const site = await signedInOnSite();
    await dynamo.setRole(world.store, SUB, 'admin');
    const { grant } = await begin(site);

    const thief = new Browser();
    const stolen = await world.call('GET', location(grant), { browser: thief });
    expect(location(stolen)).toBe(`${ADMIN}/?sign_in=expired`);
    expect(thief.cookies[COOKIES.access]).toBeUndefined();

    // Nor with a state of the thief's own.
    await world.call('GET', '/api/auth/admin/login', { browser: thief });
    const again = await world.call('GET', location(grant), { browser: thief });
    expect(location(again)).toBe(`${ADMIN}/?sign_in=expired`);
    expect(thief.cookies[COOKIES.access]).toBeUndefined();
  });

  it('refuses an expired grant, a demoted admin and a malformed state', async () => {
    const site = await signedInOnSite();
    await dynamo.setRole(world.store, SUB, 'admin');

    const late = await begin(site);
    world.advance(61 + 60);
    expect(location(await world.call('GET', location(late.grant), { browser: late.admin }))).toBe(
      `${ADMIN}/?sign_in=expired`,
    );

    const demoted = await begin(site);
    await dynamo.setRole(world.store, SUB, 'user');
    expect(
      location(await world.call('GET', location(demoted.grant), { browser: demoted.admin })),
    ).toBe(`${ADMIN}/?sign_in=forbidden`);
    expect(demoted.admin.cookies[COOKIES.access]).toBeUndefined();

    expect(
      location(await world.call('GET', '/api/auth/admin/grant?state=short', { browser: site })),
    ).toBe(`${ADMIN}/?sign_in=expired`);
  });

  it('does not accept a Bearer token in place of the site session', async () => {
    const site = await signedInOnSite();
    await dynamo.setRole(world.store, SUB, 'admin');
    const admin = new Browser();
    const login = await world.call('GET', '/api/auth/admin/login', { browser: admin });
    const grant = await world.call('GET', location(login), {
      headers: { authorization: `Bearer ${site.cookies[COOKIES.access]}` },
    });
    expect(location(grant)).toMatch(new RegExp(`^${ISSUER}/api/auth/login\\?`));
  });
});
