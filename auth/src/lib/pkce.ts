import { randomToken, safeEqual, sha256 } from './encoding';

/**
 * PKCE (RFC 7636), S256 only. We are on both sides of it: as the client when we
 * send the user to Google, and as the server when an MCP client comes to us.
 */

/** RFC 7636 §4.1: 43 to 128 unreserved characters. */
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
/** The base64url SHA-256 of a verifier is always 43 characters. */
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

export function newCodeVerifier(): string {
  return randomToken(32);
}

export function codeChallenge(verifier: string): string {
  return sha256(verifier);
}

export function isCodeChallenge(value: string): boolean {
  return CHALLENGE.test(value);
}

/** Whether `verifier` is the secret behind `challenge`. */
export function verifiesChallenge(verifier: string, challenge: string): boolean {
  return VERIFIER.test(verifier) && safeEqual(codeChallenge(verifier), challenge);
}
