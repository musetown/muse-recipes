import { describe, expect, it } from 'vitest';
import {
  codeChallenge,
  isCodeChallenge,
  newCodeVerifier,
  verifiesChallenge,
} from '../src/lib/pkce';

describe('PKCE (S256)', () => {
  it('is the base64url SHA-256 of the verifier, computed independently with WebCrypto', async () => {
    const verifier = newCodeVerifier();
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    expect(codeChallenge(verifier)).toBe(Buffer.from(digest).toString('base64url'));
  });

  it('accepts the verifier behind a challenge and nothing else', () => {
    const verifier = newCodeVerifier();
    const challenge = codeChallenge(verifier);
    expect(isCodeChallenge(challenge)).toBe(true);
    expect(verifiesChallenge(verifier, challenge)).toBe(true);
    expect(verifiesChallenge(newCodeVerifier(), challenge)).toBe(false);
    // "plain" would send the verifier as the challenge; that is not S256.
    expect(verifiesChallenge(challenge, challenge)).toBe(false);
  });

  it('refuses verifiers outside 43–128 unreserved characters', () => {
    for (const verifier of ['short', 'a'.repeat(129), `${'a'.repeat(42)} `]) {
      expect(verifiesChallenge(verifier, codeChallenge(verifier))).toBe(false);
    }
  });

  it('gives every verifier 256 bits of randomness', () => {
    const verifiers = new Set(Array.from({ length: 100 }, newCodeVerifier));
    expect(verifiers.size).toBe(100);
    for (const verifier of verifiers) expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});
