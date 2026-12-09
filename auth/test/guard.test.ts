import { describe, expect, it } from 'vitest';
import type { Role } from '../src/config';
import {
  AuthError,
  type CurrentState,
  bearerToken,
  createGuard,
  hasRole,
  requireRole,
  requireScope,
  wwwAuthenticate,
} from '../src/guard';
import { JWT_TYPES, signJwt } from '../src/lib/jwt';

const KEY = 'guard-test-key-0123456789abcdefghijkl';
const ISSUER = 'https://muse-recipes.com';
const NOW = new Date('2026-12-09T12:00:00Z');
const now = Math.floor(NOW.getTime() / 1000);

function token(overrides: Record<string, unknown> = {}, key = KEY): string {
  return signJwt(
    {
      iss: ISSUER,
      sub: 'google-sub-1',
      aud: `${ISSUER}/mcp`,
      client_id: 'mrc_abc',
      scope: 'recipes:read recipes:install',
      role: 'user',
      sid: 'session-1',
      iat: now,
      exp: now + 3600,
      ...overrides,
    },
    { key, type: JWT_TYPES.access },
  );
}

const guard = createGuard({
  issuer: ISSUER,
  signingKey: () => Promise.resolve(KEY),
  now: () => NOW,
});

const refusal = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AuthError) return [error.status, error.code];
    throw error;
  }
  return 'accepted';
};

describe('guard', () => {
  it('turns a valid access token into a principal, with no lookup', async () => {
    await expect(guard.verify(token(), 'mcp')).resolves.toEqual({
      sub: 'google-sub-1',
      role: 'user',
      scopes: ['recipes:read', 'recipes:install'],
      sessionId: 'session-1',
      clientId: 'mrc_abc',
      expiresAt: now + 3600,
    });
  });

  it('answers 401 for no token, an expired one, a forged one, or one for another resource', async () => {
    expect(await refusal(guard.verify(undefined, 'mcp'))).toEqual([401, 'missing_token']);
    expect(await refusal(guard.verify(token({ exp: now }), 'mcp'))).toEqual([401, 'invalid_token']);
    expect(await refusal(guard.verify(token({}, 'f'.repeat(32)), 'mcp'))).toEqual([
      401,
      'invalid_token',
    ]);
    expect(await refusal(guard.verify(token(), 'api'))).toEqual([401, 'invalid_token']);
    expect(await refusal(guard.verify(token({ role: 'superuser' }), 'mcp'))).toEqual([
      401,
      'invalid_token',
    ]);
  });

  it('will not take a sign-in cookie or consent token as an access token', async () => {
    const claims = { iss: ISSUER, iat: now, exp: now + 60, sub: 'x', aud: `${ISSUER}/mcp` };
    for (const type of [JWT_TYPES.transaction, JWT_TYPES.consent]) {
      const other = signJwt(claims, { key: KEY, type });
      expect(await refusal(guard.verify(other, 'mcp'))).toEqual([401, 'invalid_token']);
    }
  });

  describe('scope and role gates', () => {
    it('answers 403 for a missing scope, and names it', async () => {
      const principal = await guard.verify(token(), 'mcp');
      expect(() => requireScope(principal, 'recipes:install')).not.toThrow();
      expect(() => requireScope(principal, 'recipes:create')).toThrow(
        expect.objectContaining({
          status: 403,
          code: 'insufficient_scope',
          required: 'recipes:create',
        }),
      );
    });

    it('nests roles: admin ⊃ reviewer ⊃ user', async () => {
      const as = async (role: Role) => guard.verify(token({ role }), 'mcp');
      expect(hasRole(await as('user'), 'reviewer')).toBe(false);
      expect(hasRole(await as('reviewer'), 'reviewer')).toBe(true);
      expect(hasRole(await as('admin'), 'reviewer')).toBe(true);
      expect(hasRole(await as('reviewer'), 'admin')).toBe(false);
      const user = await as('user');
      expect(() => requireRole(user, 'reviewer')).toThrow(
        expect.objectContaining({ status: 403, code: 'insufficient_role' }),
      );
    });
  });

  describe('verifyCurrent', () => {
    const state = (
      user: { role: Role; deletedAt?: string } | undefined,
      session: { revokedAt?: number; expiresAt: number } | undefined,
    ): CurrentState => ({
      getUser: () => Promise.resolve(user),
      getSession: () => Promise.resolve(session),
    });
    const current = (s: CurrentState) =>
      createGuard({
        issuer: ISSUER,
        signingKey: () => Promise.resolve(KEY),
        now: () => NOW,
        current: s,
      });
    const live = { expiresAt: now + 1000 };

    it('uses the role stored now, not the one in the token', async () => {
      const g = current(state({ role: 'user' }, live));
      const principal = await g.verifyCurrent(token({ role: 'admin' }), 'mcp');
      expect(principal.role).toBe('user');
      expect(() => requireRole(principal, 'reviewer')).toThrow(AuthError);
    });

    it('refuses a token whose session was revoked, or whose user is gone', async () => {
      for (const s of [
        state({ role: 'admin' }, { ...live, revokedAt: now - 1 }),
        state({ role: 'admin' }, undefined),
        state(undefined, live),
        state({ role: 'admin', deletedAt: '2026-12-01T00:00:00Z' }, live),
      ]) {
        expect(await refusal(current(s).verifyCurrent(token(), 'mcp'))).toEqual([
          401,
          'invalid_token',
        ]);
      }
    });
  });

  it('reads only well-formed Bearer headers', () => {
    expect(bearerToken('Bearer abc.def.ghi')).toBe('abc.def.ghi');
    expect(bearerToken('bearer abc')).toBe('abc');
    for (const header of [undefined, '', 'Basic abc', 'Bearer', 'Bearer a b']) {
      expect(bearerToken(header)).toBeUndefined();
    }
  });

  it('points a refused client at the resource metadata (RFC 9728)', () => {
    expect(wwwAuthenticate(ISSUER, 'mcp')).toBe(
      'Bearer resource_metadata="https://muse-recipes.com/.well-known/oauth-protected-resource/mcp"',
    );
    expect(wwwAuthenticate(ISSUER, 'mcp', new AuthError('invalid_token'))).toContain(
      'error="invalid_token"',
    );
    expect(
      wwwAuthenticate(ISSUER, 'api', new AuthError('insufficient_scope', 'recipes:rate')),
    ).toContain('error="insufficient_scope", scope="recipes:rate"');
  });
});
