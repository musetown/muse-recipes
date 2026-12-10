import { AUTH_PATH_PREFIX, COOKIES, PATHS, TTL } from '../config';
import { expireCookie, serializeCookie } from '../lib/cookies';
import type { GoogleClient } from '../lib/google';
import { type AuthResponse, redirect } from '../lib/http';
import { type Claims, type JwtType, JwtError, signJwt, verifyJwt } from '../lib/jwt';
import type { AuthStore } from '../lib/store';
import type { TokenSet } from '../lib/tokens';

/**
 * One line of the log. Values are IDs, codes and counts only: never a token, a
 * code, a cookie, a secret, an email address or a name.
 */
export interface LogEntry {
  readonly level: 'info' | 'warn' | 'error';
  readonly event: string;
  readonly [field: string]: string | number | boolean | undefined;
}

/** Everything the routes need from outside. Tests supply their own. */
export interface AuthDeps {
  /** `https://ohhana.ai`: the OAuth issuer, and the origin of every URL we build. */
  readonly issuer: string;
  readonly store: AuthStore;
  readonly signingKey: () => Promise<string>;
  readonly google: GoogleClient;
  readonly now: () => Date;
  readonly log: (entry: LogEntry) => void;
}

export const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

/**
 * State we hand to the browser in a cookie instead of storing: signed, so it
 * comes back unchanged or not at all, and expiring. It is not encrypted, and
 * holds nothing its owner may not see.
 */
export async function seal(
  deps: AuthDeps,
  type: JwtType,
  claims: Claims,
  ttl: number,
): Promise<string> {
  const now = seconds(deps.now());
  return signJwt(
    { ...claims, iss: deps.issuer, iat: now, exp: now + ttl },
    { key: await deps.signingKey(), type },
  );
}

export async function unseal<T>(
  deps: AuthDeps,
  type: JwtType,
  sealed: string | undefined,
): Promise<T | undefined> {
  if (!sealed) return undefined;
  try {
    return verifyJwt(sealed, {
      key: await deps.signingKey(),
      type,
      issuer: deps.issuer,
      now: seconds(deps.now()),
    }) as T;
  } catch (error) {
    if (error instanceof JwtError) return undefined;
    throw error;
  }
}

const ACCESS = { name: COOKIES.access, path: '/', sameSite: 'Lax' } as const;
const REFRESH = { name: COOKIES.refresh, path: AUTH_PATH_PREFIX, sameSite: 'Strict' } as const;
const TRANSACTION = { name: COOKIES.transaction, path: '/', sameSite: 'Lax' } as const;
const CONSENT = { name: COOKIES.consent, path: PATHS.consent, sameSite: 'Strict' } as const;

/** The two cookies that are a web session. */
export function sessionCookies(tokens: TokenSet): string[] {
  return [
    serializeCookie({ ...ACCESS, value: tokens.accessToken, maxAge: tokens.expiresIn }),
    serializeCookie({ ...REFRESH, value: tokens.refreshToken, maxAge: TTL.refreshToken }),
  ];
}

export const clearSessionCookies = (): string[] => [expireCookie(ACCESS), expireCookie(REFRESH)];

export const transactionCookie = (value: string): string =>
  serializeCookie({ ...TRANSACTION, value, maxAge: TTL.signIn });
export const clearTransactionCookie = (): string => expireCookie(TRANSACTION);

const ADMIN_STATE = { name: COOKIES.adminState, path: '/', sameSite: 'Lax' } as const;
export const adminStateCookie = (value: string): string =>
  serializeCookie({ ...ADMIN_STATE, value, maxAge: TTL.signIn });
export const clearAdminStateCookie = (): string => expireCookie(ADMIN_STATE);

export const consentCookie = (value: string): string =>
  serializeCookie({ ...CONSENT, value, maxAge: TTL.signIn });
export const clearConsentCookie = (): string => expireCookie(CONSENT);

/** What the connect page can explain to a person. */
export type PageError =
  | 'sign_in_expired'
  | 'sign_in_cancelled'
  | 'sign_in_failed'
  | 'email_unverified'
  | 'account_closed'
  | 'unknown_client'
  | 'invalid_request';

/**
 * Sends the browser to the connect page to show an error. For failures that
 * cannot be reported to an OAuth client, because there is none or because we
 * cannot trust where it asked to be sent.
 */
export function errorPage(deps: AuthDeps, error: PageError, cookies: string[] = []): AuthResponse {
  return redirect(`${deps.issuer}${PATHS.connectPage}?error=${error}`, cookies);
}
