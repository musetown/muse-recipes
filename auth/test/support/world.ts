import { createAuthApp } from '../../src/app';
import { COOKIES } from '../../src/config';
import { parseCookies } from '../../src/lib/cookies';
import { base64url, sha256 } from '../../src/lib/encoding';
import type { AuthRequest, AuthResponse } from '../../src/lib/http';
import type { DynamoAuthStore } from '../../src/lib/dynamo-store';
import type { AuthDeps, LogEntry } from '../../src/routes/context';

export const ISSUER = 'https://muse-recipes.com';
/** Test values. Each is checked for in the logs: none may ever appear there. */
export const SIGNING_KEY = 'test-signing-key-0123456789abcdefghijklmnop';
export const GOOGLE_CLIENT_ID = '1234567890-test.apps.googleusercontent.com';
export const GOOGLE_CLIENT_SECRET = 'test-google-client-secret-value';
export const GOOGLE_CODE = 'google-authorization-code-from-test';

export interface FakeGoogleUser {
  sub: string;
  email: string;
  name?: string;
  picture?: string;
  email_verified?: boolean;
}

/** An unsigned JWT: Google's token response is trusted for its TLS, not a signature. */
function idToken(claims: Record<string, unknown>): string {
  return [
    base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' })),
    base64url(JSON.stringify(claims)),
    'unsigned',
  ].join('.');
}

/**
 * Google's token endpoint, as far as we use it. It remembers the challenge
 * from the authorization URL and checks the verifier against it, as Google does.
 */
export class FakeGoogle {
  user: FakeGoogleUser = { sub: '100000000000000000001', email: 'ada@example.com', name: 'Ada' };
  /** Overrides on the ID token's claims, to test what we refuse. */
  claims: Record<string, unknown> = {};
  /** Make the token endpoint answer this instead. */
  failure: { status: number; body: Record<string, unknown> } | undefined;
  readonly requests: URLSearchParams[] = [];
  private pending: { challenge: string; nonce: string } | undefined;

  /** Plays the user signing in at Google: returns the callback URL Google would redirect to. */
  approve(authorizationUrl: string, options: { state?: string } = {}): string {
    const url = new URL(authorizationUrl);
    this.pending = {
      challenge: url.searchParams.get('code_challenge') ?? '',
      nonce: url.searchParams.get('nonce') ?? '',
    };
    const callback = new URL(url.searchParams.get('redirect_uri') ?? '');
    callback.searchParams.set('code', GOOGLE_CODE);
    callback.searchParams.set('state', options.state ?? url.searchParams.get('state') ?? '');
    return callback.toString();
  }

  readonly fetch: typeof fetch = (_input, init) => {
    const body = new URLSearchParams(init?.body as string);
    this.requests.push(body);
    const reply = (status: number, json: Record<string, unknown>) =>
      Promise.resolve(new Response(JSON.stringify(json), { status }));
    if (this.failure) return reply(this.failure.status, this.failure.body);
    const ok =
      body.get('code') === GOOGLE_CODE &&
      body.get('client_secret') === GOOGLE_CLIENT_SECRET &&
      sha256(body.get('code_verifier') ?? '') === this.pending?.challenge;
    if (!ok) return reply(400, { error: 'invalid_grant', error_description: 'Bad Request' });
    const now = Math.floor(Date.now() / 1000);
    return reply(200, {
      access_token: 'google-access-token-never-kept',
      id_token: idToken({
        iss: 'https://accounts.google.com',
        aud: GOOGLE_CLIENT_ID,
        iat: now,
        exp: now + 3600,
        nonce: this.pending?.nonce,
        email_verified: true,
        ...this.user,
        ...this.claims,
      }),
    });
  };
}

/** A browser: keeps cookies by name, as a real one would for our host. */
export class Browser {
  cookies: Record<string, string> = {};

  take(response: AuthResponse): AuthResponse {
    for (const header of response.cookies) {
      const [pair = '', ...attributes] = header.split('; ');
      const [name, value] = Object.entries(parseCookies([pair]))[0] ?? [];
      if (!name) continue;
      if (attributes.includes('Max-Age=0')) delete this.cookies[name];
      else this.cookies[name] = value ?? '';
    }
    return response;
  }
}

export interface World {
  deps: AuthDeps;
  store: DynamoAuthStore;
  google: FakeGoogle;
  logs: LogEntry[];
  /** Moves the clock. */
  advance: (seconds: number) => void;
  call: (
    method: string,
    url: string,
    options?: {
      browser?: Browser;
      headers?: Record<string, string>;
      body?: string;
      form?: Record<string, string>;
      json?: unknown;
    },
  ) => Promise<AuthResponse>;
}

export function makeWorld(store: DynamoAuthStore): World {
  const google = new FakeGoogle();
  const logs: LogEntry[] = [];
  let clock = Date.now();
  const deps: AuthDeps = {
    issuer: ISSUER,
    store,
    signingKey: () => Promise.resolve(SIGNING_KEY),
    google: {
      clientId: GOOGLE_CLIENT_ID,
      clientSecret: () => Promise.resolve(GOOGLE_CLIENT_SECRET),
      redirectUri: `${ISSUER}/api/auth/google/callback`,
      fetch: google.fetch,
    },
    now: () => new Date(clock),
    log: (entry) => logs.push(entry),
  };
  const app = createAuthApp(deps);
  let requests = 0;

  return {
    deps,
    store,
    google,
    logs,
    advance: (seconds) => {
      clock += seconds * 1000;
    },
    call: async (method, url, options = {}) => {
      const parsed = new URL(url, ISSUER);
      const headers: Record<string, string> = { ...options.headers };
      let body = options.body ?? '';
      if (options.form) {
        headers['content-type'] = 'application/x-www-form-urlencoded';
        body = new URLSearchParams(options.form).toString();
      }
      if (options.json !== undefined) {
        headers['content-type'] = 'application/json';
        body = JSON.stringify(options.json);
      }
      const request: AuthRequest = {
        method,
        path: parsed.pathname,
        query: parsed.searchParams,
        headers,
        cookies: { ...options.browser?.cookies },
        body,
        requestId: `req-${++requests}`,
      };
      const response = await app(request);
      return options.browser ? options.browser.take(response) : response;
    },
  };
}

export const location = (response: AuthResponse): string => response.headers.location ?? '';
export const bodyOf = (response: AuthResponse): Record<string, unknown> =>
  JSON.parse(response.body) as Record<string, unknown>;
export const SAME_ORIGIN = { origin: ISSUER };
export { COOKIES };
