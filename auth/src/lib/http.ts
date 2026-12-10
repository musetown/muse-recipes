import { isTrustedOrigin } from '../config';

/**
 * The request and response the auth routes work with: plain data, so the routes
 * run the same under a test and under Lambda. `handler.ts` converts.
 */
export interface AuthRequest {
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  /** Names in lower case. */
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly cookies: Readonly<Record<string, string | undefined>>;
  readonly body: string;
  /** Returned to the caller and written to the log, so a user can quote it. */
  readonly requestId: string;
}

export interface AuthResponse {
  readonly status: number;
  readonly headers: Record<string, string>;
  /** Whole `Set-Cookie` values. */
  readonly cookies: string[];
  readonly body: string;
}

/** Nothing auth answers may be stored by a browser or by CloudFront. */
const NO_STORE = { 'cache-control': 'no-store' } as const;

export function json(
  status: number,
  body: Record<string, unknown>,
  options: { headers?: Record<string, string>; cookies?: string[] } = {},
): AuthResponse {
  return {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...NO_STORE, ...options.headers },
    cookies: options.cookies ?? [],
    body: JSON.stringify(body),
  };
}

export function redirect(location: string, cookies: string[] = []): AuthResponse {
  return { status: 302, headers: { location, ...NO_STORE }, cookies, body: '' };
}

export function noContent(
  options: { headers?: Record<string, string>; cookies?: string[] } = {},
): AuthResponse {
  return {
    status: 204,
    headers: { ...NO_STORE, ...options.headers },
    cookies: options.cookies ?? [],
    body: '',
  };
}

/**
 * An error from one of our own endpoints, in the shape the API uses: `error` is
 * a stable code, `message` is for a person, `requestId` is for quoting to us.
 */
export function problem(
  status: number,
  error: string,
  message: string,
  requestId: string,
  options: { headers?: Record<string, string>; cookies?: string[] } = {},
): AuthResponse {
  return json(status, { error, message, requestId }, options);
}

/** An OAuth error response (RFC 6749 §5.2). */
export function oauthError(
  status: number,
  error: string,
  description: string,
  headers: Record<string, string> = {},
): AuthResponse {
  return json(status, { error, error_description: description }, { headers });
}

/** `url` with `parameters` added to its query string. */
export function withQuery(url: string, parameters: Record<string, string | undefined>): string {
  const result = new URL(url);
  for (const [name, value] of Object.entries(parameters)) {
    if (value !== undefined) result.searchParams.set(name, value);
  }
  return result.toString();
}

/** The media type of the request body, without parameters, in lower case. */
export function contentType(request: AuthRequest): string {
  return (request.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

/** The body as a JSON object, or `undefined` if it is anything else. */
export function jsonBody(request: AuthRequest): Record<string, unknown> | undefined {
  if (contentType(request) !== 'application/json') return undefined;
  try {
    const value: unknown = JSON.parse(request.body);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** The body as form fields, or `undefined` if it was not sent as a form. */
export function formBody(request: AuthRequest): URLSearchParams | undefined {
  return contentType(request) === 'application/x-www-form-urlencoded'
    ? new URLSearchParams(request.body)
    : undefined;
}

/**
 * Whether a request that changes something came from our own pages. Browsers
 * send `Origin` on every such request and a page cannot forge it, so this stops
 * another site from acting with the user's cookies, on top of SameSite.
 */
export function isSameOrigin(request: AuthRequest, issuer: string): boolean {
  return isTrustedOrigin(request.headers.origin, issuer);
}
