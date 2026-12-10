import { createHmac } from 'node:crypto';
import { base64url, fromBase64url, safeEqual } from './encoding';

/**
 * JWTs signed with HMAC-SHA256 (HS256) and one key. We issue them and only our
 * own Lambdas verify them, so there is no public key to publish.
 *
 * The header's `typ` says what a token is for (an access token, the sign-in
 * round trip, a pending consent). All share the key, and `verifyJwt` accepts a
 * token only as the type it was signed as, so one can never stand in for another.
 */
export const JWT_TYPES = {
  /** RFC 9068. */
  access: 'at+jwt',
  delivery: 'mr-delivery+jwt',
  transaction: 'mr-tx+jwt',
  consent: 'mr-consent+jwt',
  adminState: 'mr-admin-state+jwt',
  adminGrant: 'mr-admin-grant+jwt',
} as const;
export type JwtType = (typeof JWT_TYPES)[keyof typeof JWT_TYPES];

export type JwtFailure =
  | 'malformed'
  | 'bad_algorithm'
  | 'wrong_type'
  | 'bad_signature'
  | 'expired'
  | 'not_yet_valid'
  | 'wrong_issuer'
  | 'wrong_audience';

/** Why a token was refused. The message never contains the token. */
export class JwtError extends Error {
  constructor(readonly reason: JwtFailure) {
    super(`JWT refused: ${reason}`);
    this.name = 'JwtError';
  }
}

export type Claims = Record<string, unknown>;

/** The shortest key we sign with: 32 random bytes, as RFC 7518 requires for HS256. */
export const MIN_KEY_LENGTH = 32;

/** No token of ours comes near this; longer input is refused before any work is done. */
const MAX_TOKEN_LENGTH = 4096;

/** Clocks of our own Lambdas differ by far less than this many seconds. */
const CLOCK_SKEW = 60;

function signature(signingInput: string, key: string): string {
  return createHmac('sha256', key).update(signingInput).digest('base64url');
}

export function signJwt(claims: Claims, options: { key: string; type: JwtType }): string {
  if (options.key.length < MIN_KEY_LENGTH) {
    throw new Error('Signing key is too short');
  }
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: options.type }));
  const payload = base64url(JSON.stringify(claims));
  const signingInput = `${header}.${payload}`;
  return `${signingInput}.${signature(signingInput, options.key)}`;
}

function parseObject(part: string): Claims | undefined {
  const text = fromBase64url(part);
  if (text === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Claims)
      : undefined;
  } catch {
    return undefined;
  }
}

export interface VerifyOptions {
  readonly key: string;
  readonly type: JwtType;
  readonly issuer: string;
  /** When given, the token's `aud` must be exactly this. */
  readonly audience?: string;
  /** The current time, in seconds since the epoch. */
  readonly now: number;
}

/** Returns the claims of a token we signed, or throws `JwtError`. */
export function verifyJwt(token: string, options: VerifyOptions): Claims {
  if (token.length > MAX_TOKEN_LENGTH) throw new JwtError('malformed');
  const parts = token.split('.');
  const [headerPart, payloadPart, signaturePart] = parts;
  if (parts.length !== 3 || !headerPart || !payloadPart || !signaturePart) {
    throw new JwtError('malformed');
  }

  const header = parseObject(headerPart);
  if (!header) throw new JwtError('malformed');
  // Exactly HS256: never "none", and never an algorithm the token picks for us.
  if (header.alg !== 'HS256') throw new JwtError('bad_algorithm');
  if (header.typ !== options.type) throw new JwtError('wrong_type');

  if (!safeEqual(signaturePart, signature(`${headerPart}.${payloadPart}`, options.key))) {
    throw new JwtError('bad_signature');
  }

  const claims = parseObject(payloadPart);
  if (!claims) throw new JwtError('malformed');
  if (typeof claims.exp !== 'number' || claims.exp <= options.now) throw new JwtError('expired');
  if (typeof claims.iat !== 'number' || claims.iat > options.now + CLOCK_SKEW) {
    throw new JwtError('not_yet_valid');
  }
  if (claims.iss !== options.issuer) throw new JwtError('wrong_issuer');
  if (options.audience !== undefined && claims.aud !== options.audience) {
    throw new JwtError('wrong_audience');
  }
  return claims;
}
