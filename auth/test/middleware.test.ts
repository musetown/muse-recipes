import { describe, expect, it } from 'vitest';
import { COOKIES, type Role } from '../src/config';
import { createGuard } from '../src/guard';
import { signJwt, JWT_TYPES } from '../src/lib/jwt';
import { authorizeApi, authorizeMcpTool } from '../src/middleware';

const issuer = 'https://ohhana.ai';
const key = 'middleware-test-key-not-a-real-secret';
const now = 100000;
const token = (aud = 'api', scope = 'recipes:create', role = 'user') =>
  signJwt(
    {
      iss: issuer,
      aud: `${issuer}/${aud}`,
      sub: 'test-user',
      sid: 'test-session',
      client_id: 'test-client',
      role,
      scope,
      iat: now,
      exp: now + 60,
    },
    { key, type: JWT_TYPES.access },
  );
const guard = (role: Role = 'user', revoked = false) =>
  createGuard({
    issuer,
    signingKey: () => Promise.resolve(key),
    now: () => new Date(now * 1000),
    current: {
      getUser: () => Promise.resolve({ role }),
      getSession: () =>
        Promise.resolve({ expiresAt: now + 1000, ...(revoked ? { revokedAt: now } : {}) }),
    },
  });

describe('API middleware', () => {
  it('accepts same-origin cookie writes and cookie-header lists', async () => {
    await expect(
      authorizeApi(
        guard(),
        issuer,
        {
          method: 'POST',
          headers: { Origin: issuer, Cookie: `other=1; ${COOKIES.access}=${token()}` },
        },
        { scope: 'recipes:create' },
      ),
    ).resolves.toMatchObject({ sub: 'test-user' });
  });
  it('refuses cross-origin cookie writes and missing Origin', async () => {
    for (const origin of [undefined, 'https://untrusted.example']) {
      await expect(
        authorizeApi(guard(), issuer, {
          method: 'POST',
          headers: { origin },
          cookies: [`${COOKIES.access}=${token()}`],
        }),
      ).rejects.toMatchObject({ status: 401 });
    }
  });
  it('accepts Bearer calls without Origin but never falls back from invalid Bearer to cookies', async () => {
    await expect(
      authorizeApi(guard(), issuer, {
        method: 'POST',
        headers: { authorization: `Bearer ${token()}` },
      }),
    ).resolves.toMatchObject({ sub: 'test-user' });
    await expect(
      authorizeApi(guard(), issuer, {
        method: 'GET',
        headers: { authorization: 'Basic invalid' },
        cookies: [`${COOKIES.access}=${token()}`],
      }),
    ).rejects.toMatchObject({ status: 401 });
  });
  it('uses current roles and rejects revoked sessions for privileged actions', async () => {
    const request = {
      method: 'POST',
      headers: { authorization: `Bearer ${token('api', 'recipes:create', 'admin')}` },
    };
    await expect(
      authorizeApi(guard('user'), issuer, request, { role: 'reviewer' }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      authorizeApi(guard('reviewer'), issuer, request, { role: 'admin' }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      authorizeApi(guard('admin', true), issuer, request, { role: 'admin' }),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      authorizeApi(guard('admin'), issuer, request, { role: 'reviewer' }),
    ).resolves.toMatchObject({ role: 'admin' });
  });
});

describe('MCP tool policy', () => {
  it('allows declared public read and update-check tools anonymously', async () => {
    for (const tool of [
      'list_templates',
      'get_skill',
      'check_skill_updates',
      'check_for_updates',
    ]) {
      await expect(authorizeMcpTool(guard(), tool)).resolves.toBeUndefined();
    }
    await expect(authorizeMcpTool(guard(), 'unknown_tool')).rejects.toMatchObject({ status: 403 });
  });
  it.each([
    ['upload_template', 'recipes:create'],
    ['update_template', 'recipes:create'],
    ['rate_template', 'recipes:rate'],
    ['use_template', 'recipes:install'],
    ['get_template', 'recipes:install'],
    ['claim_username', 'recipes:create'],
    ['whoami', 'recipes:read'],
    ['my_templates', 'recipes:read'],
    ['my_installs', 'recipes:read'],
  ])('%s requires its scope and the MCP audience', async (tool, scope) => {
    await expect(authorizeMcpTool(guard(), tool)).rejects.toMatchObject({ status: 401 });
    await expect(
      authorizeMcpTool(guard(), tool, `Bearer ${token('api', scope)}`),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      authorizeMcpTool(guard(), tool, `Bearer ${token('mcp', '')}`),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      authorizeMcpTool(guard(), tool, `Bearer ${token('mcp', scope)}`),
    ).resolves.toMatchObject({ sub: 'test-user' });
  });
});
