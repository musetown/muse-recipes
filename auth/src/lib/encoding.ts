import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

const BASE64URL = /^[A-Za-z0-9_-]*$/;

/** Decodes base64url text to UTF-8; `undefined` if it is not base64url. */
export function fromBase64url(input: string): string | undefined {
  return BASE64URL.test(input) ? Buffer.from(input, 'base64url').toString('utf8') : undefined;
}

/** SHA-256, as base64url. How every code and refresh token is stored: never the value itself. */
export function sha256(input: string): string {
  return createHash('sha256').update(input).digest('base64url');
}

/** `bytes` of randomness as base64url: 32 bytes is 43 characters and 256 bits. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** Compares two strings in time that does not depend on where they differ. */
export function safeEqual(a: string, b: string): boolean {
  // Hashing first gives timingSafeEqual the equal lengths it requires.
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}
