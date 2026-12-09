import { COOKIES, PATHS, SCOPES, TTL, WEB_CLIENT_ID, resourceUrl } from '../config';
import { AuthError, bearerToken, createGuard } from '../guard';
import { randomToken, safeEqual } from '../lib/encoding';
import { GoogleError, exchangeGoogleCode, googleAuthorizationUrl } from '../lib/google';
import {
  type AuthRequest,
  type AuthResponse,
  isSameOrigin,
  json,
  noContent,
  problem,
  redirect,
  withQuery,
} from '../lib/http';
import { JWT_TYPES } from '../lib/jwt';
import { codeChallenge, newCodeVerifier } from '../lib/pkce';
import { refreshSession, revokeRefreshToken, startSession } from '../lib/tokens';
import {
  type AuthDeps,
  type PageError,
  clearSessionCookies,
  clearTransactionCookie,
  consentCookie,
  errorPage,
  seal,
  seconds,
  sessionCookies,
  transactionCookie,
  unseal,
} from './context';

/**
 * Sign-in with Google and the web session (DESIGN.md §3.6).
 *
 * Both ways in share the round trip to Google: the site's own sign-in
 * (`flow: 'web'`), which ends with session cookies, and an MCP client's
 * authorization request (`flow: 'mcp'`), which goes on to the consent page.
 */

/** What we remember while the browser is at Google. Lives in the transaction cookie. */
interface TransactionBase {
  /** Echoed back by Google; must match, which ties the answer to this browser. */
  readonly state: string;
  /** Echoed back inside the ID token; ties the token to this sign-in. */
  readonly nonce: string;
  /** PKCE: the secret half, which only this browser's cookie and our token request ever hold. */
  readonly codeVerifier: string;
}
export interface WebTransaction extends TransactionBase {
  readonly flow: 'web';
  readonly returnTo: string;
}
export interface McpTransaction extends TransactionBase {
  readonly flow: 'mcp';
  readonly clientId: string;
  readonly clientName?: string;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly scope: string;
  readonly clientState?: string;
  readonly audience: string;
}
export type Transaction = WebTransaction | McpTransaction;

/** The MCP client request the user is being asked about. Lives in the consent cookie. */
export interface PendingConsent extends Omit<McpTransaction, keyof TransactionBase | 'flow'> {
  readonly sub: string;
  readonly name: string;
  readonly email: string;
  /** The page must send this back; another site cannot read it. */
  readonly csrf: string;
  readonly authTime: number;
}

/**
 * A path on this site to land on after sign-in. Anything that could lead
 * elsewhere (`//host`, `/\host`, a full URL) becomes the home page.
 */
export function safeReturnPath(value: string | null): string {
  if (!value || value.length > 512) return '/';
  return /^\/(?![/\\])[\x21-\x7e]*$/.test(value) && !value.includes('\\') ? value : '/';
}

/** Sets the transaction cookie and sends the browser to Google. */
export async function beginGoogleSignIn(
  deps: AuthDeps,
  transaction:
    Omit<WebTransaction, keyof TransactionBase> | Omit<McpTransaction, keyof TransactionBase>,
): Promise<AuthResponse> {
  const base: TransactionBase = {
    state: randomToken(),
    nonce: randomToken(),
    codeVerifier: newCodeVerifier(),
  };
  const sealed = await seal(deps, JWT_TYPES.transaction, { ...transaction, ...base }, TTL.signIn);
  return redirect(
    googleAuthorizationUrl(deps.google, {
      state: base.state,
      nonce: base.nonce,
      codeChallenge: codeChallenge(base.codeVerifier),
      // An MCP client is being given access to an account: have the user pick
      // which one. The site's own sign-in goes straight through.
      selectAccount: transaction.flow === 'mcp',
    }),
    [transactionCookie(sealed)],
  );
}

/** `GET /api/auth/login`: the site's own "Sign in with Google". */
export function login(deps: AuthDeps, request: AuthRequest): Promise<AuthResponse> {
  return beginGoogleSignIn(deps, {
    flow: 'web',
    returnTo: safeReturnPath(request.query.get('return_to')),
  });
}

/** `GET /api/auth/google/callback`: Google sends the browser back here. */
export async function googleCallback(deps: AuthDeps, request: AuthRequest): Promise<AuthResponse> {
  const clear = clearTransactionCookie();
  const transaction = await unseal<Transaction>(
    deps,
    JWT_TYPES.transaction,
    request.cookies[COOKIES.transaction],
  );
  const state = request.query.get('state');
  // No cookie, an expired one, or an answer to a question this browser did not
  // ask. Nothing here can be trusted, so nothing is redirected to a client.
  if (!transaction || !state || !safeEqual(state, transaction.state)) {
    return errorPage(deps, 'sign_in_expired', [clear]);
  }

  // From here the redirect URI is one we validated before leaving for Google,
  // so an MCP client is told about failures the OAuth way.
  const fail = (page: PageError, oauth: 'access_denied' | 'server_error'): AuthResponse =>
    transaction.flow === 'mcp'
      ? redirect(
          withQuery(transaction.redirectUri, {
            error: oauth,
            state: transaction.clientState,
            iss: deps.issuer,
          }),
          [clear],
        )
      : errorPage(deps, page, [clear]);

  const code = request.query.get('code');
  if (request.query.has('error') || !code) return fail('sign_in_cancelled', 'access_denied');

  let identity;
  try {
    identity = await exchangeGoogleCode(deps.google, {
      code,
      codeVerifier: transaction.codeVerifier,
      nonce: transaction.nonce,
      now: deps.now(),
    });
  } catch (error) {
    if (!(error instanceof GoogleError)) throw error;
    deps.log({
      level: 'warn',
      event: 'auth.google.refused',
      reason: error.reason,
      detail: error.detail,
    });
    return error.reason === 'email_unverified'
      ? fail('email_unverified', 'access_denied')
      : fail('sign_in_failed', 'server_error');
  }

  const user = await deps.store.signInUser(identity, deps.now());
  if (user.deletedAt !== undefined) return fail('account_closed', 'access_denied');
  deps.log({
    level: 'info',
    event: 'auth.sign_in',
    sub: user.sub,
    flow: transaction.flow,
    firstSignIn: user.createdAt === user.lastSeenAt,
  });
  const authTime = seconds(deps.now());

  if (transaction.flow === 'web') {
    const tokens = await startSession(deps, {
      user,
      clientId: WEB_CLIENT_ID,
      audience: resourceUrl(deps.issuer, 'api'),
      scope: SCOPES.join(' '),
      authTime,
    });
    if (!tokens) throw new Error('A new session ID was already taken');
    return redirect(`${deps.issuer}${transaction.returnTo}`, [clear, ...sessionCookies(tokens)]);
  }

  // Signed in, but the client gets nothing until the user says so on the
  // consent page. Any client can register itself, so this question is what
  // stops one from quietly obtaining access to an account.
  const pending: PendingConsent = {
    clientId: transaction.clientId,
    clientName: transaction.clientName,
    redirectUri: transaction.redirectUri,
    codeChallenge: transaction.codeChallenge,
    scope: transaction.scope,
    clientState: transaction.clientState,
    audience: transaction.audience,
    sub: user.sub,
    name: user.name,
    email: user.email,
    csrf: randomToken(),
    authTime,
  };
  const sealed = await seal(deps, JWT_TYPES.consent, { ...pending }, TTL.signIn);
  return redirect(`${deps.issuer}${PATHS.connectPage}`, [clear, consentCookie(sealed)]);
}

/** `GET /api/auth/session`: who is signed in on this browser. */
export async function session(deps: AuthDeps, request: AuthRequest): Promise<AuthResponse> {
  const unauthenticated = () =>
    problem(401, 'unauthenticated', 'Not signed in.', request.requestId);
  const guard = createGuard(deps);
  let principal;
  try {
    principal = await guard.verify(
      bearerToken(request.headers.authorization) ?? request.cookies[COOKIES.access],
      'api',
    );
  } catch (error) {
    if (error instanceof AuthError) return unauthenticated();
    throw error;
  }
  // This endpoint is how a page learns the truth, so it checks the table too:
  // a signed-out session is signed out here at once, not when its token expires.
  const [current, user] = await Promise.all([
    deps.store.getSession(principal.sub, principal.sessionId),
    deps.store.getUser(principal.sub),
  ]);
  if (
    !current ||
    current.revokedAt !== undefined ||
    current.expiresAt <= seconds(deps.now()) ||
    !user ||
    user.deletedAt !== undefined
  ) {
    return unauthenticated();
  }
  return json(200, {
    user: {
      id: user.sub,
      name: user.name,
      email: user.email,
      picture: user.picture ?? null,
      role: user.role,
    },
    scopes: principal.scopes,
    expires_at: principal.expiresAt,
  });
}

const FORBIDDEN_ORIGIN = (request: AuthRequest) =>
  problem(403, 'forbidden_origin', 'This request must come from the site.', request.requestId);

/** `POST /api/auth/refresh`: trades the refresh cookie for a new pair of cookies. */
export async function refresh(deps: AuthDeps, request: AuthRequest): Promise<AuthResponse> {
  if (!isSameOrigin(request, deps.issuer)) return FORBIDDEN_ORIGIN(request);
  const refreshToken = request.cookies[COOKIES.refresh];
  const result = refreshToken
    ? await refreshSession(deps, { refreshToken, clientId: WEB_CLIENT_ID })
    : undefined;
  if (!result?.ok) {
    if (result) logRefreshFailure(deps, result);
    return problem(401, 'unauthenticated', 'Not signed in.', request.requestId, {
      cookies: clearSessionCookies(),
    });
  }
  return json(
    200,
    { expires_in: result.tokens.expiresIn },
    { cookies: sessionCookies(result.tokens) },
  );
}

/** `POST /api/auth/logout`: ends the session and removes its cookies. */
export async function logout(deps: AuthDeps, request: AuthRequest): Promise<AuthResponse> {
  if (!isSameOrigin(request, deps.issuer)) return FORBIDDEN_ORIGIN(request);
  const refreshToken = request.cookies[COOKIES.refresh];
  if (refreshToken) {
    const revoked = await revokeRefreshToken(deps, { refreshToken, clientId: WEB_CLIENT_ID });
    if (revoked) deps.log({ level: 'info', event: 'auth.sign_out', ...revoked });
  }
  return noContent({ cookies: clearSessionCookies() });
}

export function logRefreshFailure(
  deps: AuthDeps,
  result: { reason: string; sub?: string; sessionId?: string },
): void {
  deps.log({
    // Reuse means a refresh token was copied or replayed: worth a look.
    level: result.reason === 'reuse' ? 'warn' : 'info',
    event: 'auth.refresh.refused',
    reason: result.reason,
    // A refused refresh token can contain attacker-chosen IDs or personal data.
  });
}
