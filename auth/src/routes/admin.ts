import { COOKIES, PATHS, SCOPES, TTL, WEB_CLIENT_ID, adminOrigin, resourceUrl } from '../config';
import { AuthError, createGuard } from '../guard';
import { randomToken, safeEqual, sha256 } from '../lib/encoding';
import { type AuthRequest, type AuthResponse, redirect } from '../lib/http';
import { JWT_TYPES } from '../lib/jwt';
import { startSession } from '../lib/tokens';
import {
  type AuthDeps,
  adminStateCookie,
  clearAdminStateCookie,
  seal,
  seconds,
  sessionCookies,
  unseal,
} from './context';

/**
 * Sign-in for the admin console at `admin.<site>`.
 *
 * Session cookies are host-only (`__Host-`), so the console cannot see the
 * site's session. It gets its own from the same Google sign-in, in three hops:
 *
 * 1. `adminLogin`, on the admin host: remembers a random state in a cookie.
 * 2. `adminGrant`, on the site: the signed-in user, if their stored role is
 *    admin now, gets a one-minute grant bound to that state. Anyone else gets
 *    nothing. No session? Google sign-in first, then back here.
 * 3. `adminCallback`, on the admin host: the grant plus the matching state
 *    cookie start a session there.
 *
 * A grant alone is useless: only the browser that began at step 1 holds the
 * state it is bound to. The role is read from the table at steps 2 and 3, and
 * again by every admin API call.
 */

interface AdminState {
  readonly state: string;
}
interface AdminGrant {
  readonly sub: string;
  /** SHA-256 of the state the admin host's cookie holds. */
  readonly stateHash: string;
  readonly authTime: number;
}

const STATE = /^[\w-]{43}$/;
const denied = (deps: AuthDeps, reason: 'forbidden' | 'expired', cookies: string[] = []) =>
  redirect(`${adminOrigin(deps.issuer)}/?sign_in=${reason}`, cookies);

/** `GET /api/auth/admin/login`, on the admin host. */
export async function adminLogin(deps: AuthDeps): Promise<AuthResponse> {
  const state = randomToken();
  const sealed = await seal(deps, JWT_TYPES.adminState, { state }, TTL.signIn);
  return redirect(`${deps.issuer}${PATHS.adminGrant}?state=${state}`, [adminStateCookie(sealed)]);
}

/** `GET /api/auth/admin/grant?state=…`, on the site's own host. */
export async function adminGrant(deps: AuthDeps, request: AuthRequest): Promise<AuthResponse> {
  const state = request.query.get('state');
  if (!state || !STATE.test(state)) return denied(deps, 'expired');
  let principal;
  try {
    // Cookie only: a Bearer token is some client's, not this browser's session.
    principal = await createGuard(deps).verify(request.cookies[COOKIES.access], 'api');
  } catch (error) {
    if (!(error instanceof AuthError)) throw error;
    // Not signed in on the site (or the hour-long access cookie lapsed): sign
    // in with Google, then come back to this same URL.
    return redirect(
      `${deps.issuer}${PATHS.login}?return_to=${encodeURIComponent(`${PATHS.adminGrant}?state=${state}`)}`,
    );
  }
  const [session, user] = await Promise.all([
    deps.store.getSession(principal.sub, principal.sessionId),
    deps.store.getUser(principal.sub),
  ]);
  const live =
    session !== undefined &&
    session.revokedAt === undefined &&
    session.expiresAt > seconds(deps.now()) &&
    session.clientId === WEB_CLIENT_ID;
  if (!live || !user || user.deletedAt !== undefined || user.role !== 'admin') {
    deps.log({ level: 'warn', event: 'auth.admin.refused', sub: principal.sub });
    return denied(deps, 'forbidden');
  }
  const grant = await seal(
    deps,
    JWT_TYPES.adminGrant,
    { sub: user.sub, stateHash: sha256(state), authTime: session.authTime },
    TTL.adminGrant,
  );
  return redirect(`${adminOrigin(deps.issuer)}${PATHS.adminCallback}?grant=${grant}`);
}

/** `GET /api/auth/admin/callback?grant=…`, on the admin host. */
export async function adminCallback(deps: AuthDeps, request: AuthRequest): Promise<AuthResponse> {
  const clear = clearAdminStateCookie();
  const [state, grant] = await Promise.all([
    unseal<AdminState>(deps, JWT_TYPES.adminState, request.cookies[COOKIES.adminState]),
    unseal<AdminGrant>(deps, JWT_TYPES.adminGrant, request.query.get('grant') ?? undefined),
  ]);
  if (
    !state ||
    !grant ||
    typeof state.state !== 'string' ||
    typeof grant.stateHash !== 'string' ||
    typeof grant.sub !== 'string' ||
    !safeEqual(sha256(state.state), grant.stateHash)
  )
    return denied(deps, 'expired', [clear]);
  const user = await deps.store.getUser(grant.sub);
  if (!user || user.deletedAt !== undefined || user.role !== 'admin')
    return denied(deps, 'forbidden', [clear]);
  const tokens = await startSession(deps, {
    user,
    clientId: WEB_CLIENT_ID,
    audience: resourceUrl(deps.issuer, 'api'),
    scope: SCOPES.join(' '),
    authTime: typeof grant.authTime === 'number' ? grant.authTime : seconds(deps.now()),
  });
  if (!tokens) throw new Error('A new session ID was already taken');
  deps.log({ level: 'info', event: 'auth.admin.sign_in', sub: user.sub });
  return redirect(`${adminOrigin(deps.issuer)}/`, [clear, ...sessionCookies(tokens)]);
}
