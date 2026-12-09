export interface CookieOptions {
  readonly name: string;
  readonly value: string;
  /** Seconds. 0 deletes the cookie. */
  readonly maxAge: number;
  readonly path: string;
  readonly sameSite: 'Lax' | 'Strict';
}

/** Every cookie we set is `Secure` and `HttpOnly`: sent over TLS only, and invisible to scripts. */
export function serializeCookie(cookie: CookieOptions): string {
  return [
    `${cookie.name}=${cookie.value}`,
    `Max-Age=${cookie.maxAge}`,
    `Path=${cookie.path}`,
    'Secure',
    'HttpOnly',
    `SameSite=${cookie.sameSite}`,
  ].join('; ');
}

/** The `Set-Cookie` value that deletes a cookie. Name, path and flags must match the original. */
export function expireCookie(cookie: Omit<CookieOptions, 'value' | 'maxAge'>): string {
  return serializeCookie({ ...cookie, value: '', maxAge: 0 });
}

/**
 * Cookies by name, from `name=value` pairs: API Gateway's `cookies` array, or
 * the pieces of a `Cookie` header split on `;`. The first of a name wins.
 */
export function parseCookies(pairs: readonly string[]): Record<string, string> {
  const cookies: Record<string, string> = {};
  for (const pair of pairs) {
    const separator = pair.indexOf('=');
    if (separator < 1) continue;
    const name = pair.slice(0, separator).trim();
    if (!(name in cookies)) cookies[name] = pair.slice(separator + 1).trim();
  }
  return cookies;
}
