import { fromBase64url, safeEqual } from './encoding';
import type { GoogleIdentity } from './store';

/**
 * Google as identity provider, and nothing more (DESIGN.md §2.3): the OAuth 2.0
 * authorization-code flow with PKCE, asking for `openid email profile`. We use
 * the ID token to learn who signed in and then throw every Google token away;
 * sessions are our own.
 */
export const GOOGLE = {
  authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenEndpoint: 'https://oauth2.googleapis.com/token',
  /** Both spellings are in use (Google's OpenID Connect documentation). */
  issuers: ['https://accounts.google.com', 'accounts.google.com'],
  scope: 'openid email profile',
} as const;

export type GoogleFailure =
  /** Google refused the code, or could not be reached. */
  | 'exchange_failed'
  /** The ID token is not for us, not for this sign-in, or expired. */
  | 'invalid_id_token'
  /** Google has not verified the email address. */
  | 'email_unverified';

/** Why a Google sign-in was not accepted. The message carries no token and no secret. */
export class GoogleError extends Error {
  constructor(
    readonly reason: GoogleFailure,
    /** For the log: an HTTP status or a fixed local validation reason. */
    readonly detail?: string,
  ) {
    super(`Google sign-in failed: ${reason}`);
    this.name = 'GoogleError';
  }
}

export interface GoogleClient {
  readonly clientId: string;
  readonly clientSecret: () => Promise<string>;
  /** `https://muse-recipes.com/api/auth/google/callback`, as registered with Google. */
  readonly redirectUri: string;
  readonly fetch: typeof fetch;
}

/** Where to send the browser to sign in with Google. */
export function googleAuthorizationUrl(
  client: Pick<GoogleClient, 'clientId' | 'redirectUri'>,
  request: {
    readonly state: string;
    readonly nonce: string;
    readonly codeChallenge: string;
    /** Make Google show its account chooser even when only one account is signed in. */
    readonly selectAccount: boolean;
  },
): string {
  const url = new URL(GOOGLE.authorizationEndpoint);
  url.search = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: client.redirectUri,
    response_type: 'code',
    scope: GOOGLE.scope,
    state: request.state,
    nonce: request.nonce,
    code_challenge: request.codeChallenge,
    code_challenge_method: 'S256',
    ...(request.selectAccount ? { prompt: 'select_account' } : {}),
  }).toString();
  return url.toString();
}

function claimsOf(idToken: string): Record<string, unknown> | undefined {
  const payload = idToken.split('.')[1];
  const text = payload === undefined ? undefined : fromBase64url(payload);
  if (text === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Exchanges Google's authorization code for the identity of the person who
 * signed in.
 *
 * The ID token's signature is not checked, and need not be: it arrives in the
 * body of our own TLS request to Google's token endpoint, which OpenID Connect
 * Core §3.1.3.7 accepts in place of the signature. Its claims are checked: that
 * it was issued by Google, for our client, for this sign-in (`nonce`), and has
 * not expired.
 */
export async function exchangeGoogleCode(
  client: GoogleClient,
  input: {
    readonly code: string;
    readonly codeVerifier: string;
    readonly nonce: string;
    readonly now: Date;
  },
): Promise<GoogleIdentity> {
  let response: Response;
  try {
    response = await client.fetch(GOOGLE.tokenEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: input.code,
        code_verifier: input.codeVerifier,
        client_id: client.clientId,
        client_secret: await client.clientSecret(),
        redirect_uri: client.redirectUri,
      }).toString(),
      signal: AbortSignal.timeout(10_000),
      redirect: 'error',
    });
  } catch {
    throw new GoogleError('exchange_failed', 'unreachable');
  }

  let body: Record<string, unknown>;
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    throw new GoogleError('exchange_failed', `status ${response.status}, body not JSON`);
  }
  if (!response.ok) {
    // No text from Google's response is safe to put in the log.
    throw new GoogleError('exchange_failed', `status ${response.status}`);
  }

  const claims = typeof body.id_token === 'string' ? claimsOf(body.id_token) : undefined;
  if (!claims) throw new GoogleError('invalid_id_token', 'missing or unreadable');
  const { iss, aud, exp, nonce, sub, email, email_verified: emailVerified, name, picture } = claims;

  if (typeof iss !== 'string' || !(GOOGLE.issuers as readonly string[]).includes(iss)) {
    throw new GoogleError('invalid_id_token', 'issuer');
  }
  if (aud !== client.clientId) throw new GoogleError('invalid_id_token', 'audience');
  if (claims.azp !== undefined && claims.azp !== client.clientId) {
    throw new GoogleError('invalid_id_token', 'authorized_party');
  }
  if (typeof exp !== 'number' || exp * 1000 <= input.now.getTime()) {
    throw new GoogleError('invalid_id_token', 'expired');
  }
  if (typeof nonce !== 'string' || !safeEqual(nonce, input.nonce)) {
    throw new GoogleError('invalid_id_token', 'nonce');
  }
  if (typeof sub !== 'string' || sub === '' || sub.length > 255) {
    throw new GoogleError('invalid_id_token', 'subject');
  }
  if (typeof email !== 'string' || email === '') throw new GoogleError('invalid_id_token', 'email');
  if (emailVerified !== true) throw new GoogleError('email_unverified');

  return {
    sub,
    email,
    name: typeof name === 'string' && name.trim() !== '' ? name.trim().slice(0, 200) : email,
    picture:
      typeof picture === 'string' && picture.startsWith('https://') && picture.length <= 1024
        ? picture
        : undefined,
  };
}
