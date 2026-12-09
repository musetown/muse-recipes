import { describe, expect, it } from 'vitest';
import { base64url } from '../src/lib/encoding';
import { JWT_TYPES, JwtError, signJwt, verifyJwt } from '../src/lib/jwt';

const KEY = 'k'.repeat(32);
const ISSUER = 'https://muse-recipes.com';
const NOW = 1_800_000_000;
const claims = { iss: ISSUER, aud: `${ISSUER}/mcp`, sub: 'u1', iat: NOW, exp: NOW + 3600 };
const options = { key: KEY, type: JWT_TYPES.access, issuer: ISSUER, now: NOW };

const reason = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    if (error instanceof JwtError) return error.reason;
    throw error;
  }
  return 'accepted';
};

describe('JWT', () => {
  it('round-trips the claims of a token we signed', () => {
    const token = signJwt(claims, { key: KEY, type: JWT_TYPES.access });
    expect(verifyJwt(token, { ...options, audience: `${ISSUER}/mcp` })).toEqual(claims);
  });

  it('refuses a key shorter than 32 characters', () => {
    expect(() => signJwt(claims, { key: 'short', type: JWT_TYPES.access })).toThrow(/too short/);
  });

  it('refuses a token past its exp, and accepts it one second before', () => {
    const token = signJwt(claims, { key: KEY, type: JWT_TYPES.access });
    expect(reason(() => verifyJwt(token, { ...options, now: NOW + 3599 }))).toBe('accepted');
    expect(reason(() => verifyJwt(token, { ...options, now: NOW + 3600 }))).toBe('expired');
  });

  it('refuses a token from the future and a token with no exp', () => {
    const future = signJwt({ ...claims, iat: NOW + 600 }, { key: KEY, type: JWT_TYPES.access });
    expect(reason(() => verifyJwt(future, options))).toBe('not_yet_valid');
    const forever = signJwt({ ...claims, exp: undefined }, { key: KEY, type: JWT_TYPES.access });
    expect(reason(() => verifyJwt(forever, options))).toBe('expired');
  });

  it('refuses another key, another issuer and another audience', () => {
    const token = signJwt(claims, { key: KEY, type: JWT_TYPES.access });
    expect(reason(() => verifyJwt(token, { ...options, key: 'x'.repeat(32) }))).toBe(
      'bad_signature',
    );
    expect(reason(() => verifyJwt(token, { ...options, issuer: 'https://evil.example' }))).toBe(
      'wrong_issuer',
    );
    expect(reason(() => verifyJwt(token, { ...options, audience: `${ISSUER}/api` }))).toBe(
      'wrong_audience',
    );
  });

  it('refuses a token whose payload was changed after signing', () => {
    const [header, , signature] = signJwt(claims, { key: KEY, type: JWT_TYPES.access }).split('.');
    const payload = base64url(JSON.stringify({ ...claims, sub: 'someone-else' }));
    expect(reason(() => verifyJwt(`${header}.${payload}.${signature}`, options))).toBe(
      'bad_signature',
    );
  });

  it('refuses alg "none" and any algorithm other than HS256', () => {
    const payload = base64url(JSON.stringify(claims));
    for (const alg of ['none', 'RS256', 'HS512']) {
      const header = base64url(JSON.stringify({ alg, typ: JWT_TYPES.access }));
      expect(reason(() => verifyJwt(`${header}.${payload}.x`, options))).toBe('bad_algorithm');
    }
  });

  it('accepts a token only as the type it was signed as', () => {
    const transaction = signJwt(claims, { key: KEY, type: JWT_TYPES.transaction });
    expect(reason(() => verifyJwt(transaction, options))).toBe('wrong_type');
  });

  it('refuses garbage without throwing anything but JwtError', () => {
    for (const token of ['', 'a.b', 'a.b.c', '...', 'x'.repeat(5000), '!!.??.##']) {
      expect(reason(() => verifyJwt(token, options))).toBe('malformed');
    }
  });
});
