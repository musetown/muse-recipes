import { TTL, type Role } from '../config';
import { base64url, fromBase64url, randomToken, safeEqual, sha256 } from './encoding';
import { JWT_TYPES, signJwt } from './jwt';
import type { AuthStore, Session, User } from './store';

export interface TokenDeps {
  readonly store: AuthStore;
  readonly signingKey: () => Promise<string>;
  /** `https://muse-recipes.com`: the `iss` of every token. */
  readonly issuer: string;
  readonly now: () => Date;
}

export interface TokenSet {
  readonly accessToken: string;
  readonly refreshToken: string;
  /** Seconds the access token is good for. */
  readonly expiresIn: number;
  readonly scope: string;
}

const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

/**
 * A refresh token is random: `mrr.<user>.<session>.<proof>.<secret>`.
 * The first two parts only say which item to read; the table holds a hash of
 * the whole token and its stable proof, so a copy of the table cannot sign in.
 * The proof authenticates reuse/revocation even after rotation: knowing the
 * public user/session IDs in an access JWT cannot be used to end a session.
 */
const REFRESH_PREFIX = 'mrr';

function newRefreshToken(sub: string, sessionId: string, proof: string): string {
  return [REFRESH_PREFIX, base64url(sub), sessionId, proof, randomToken()].join('.');
}

function parseRefreshToken(
  token: string,
): { sub: string; sessionId: string; proof: string } | undefined {
  if (token.length > 1024) return undefined;
  const [prefix, encodedSub, sessionId, proof, secret, ...extra] = token.split('.');
  if (
    prefix !== REFRESH_PREFIX ||
    !encodedSub ||
    !sessionId ||
    !proof ||
    !secret ||
    extra.length > 0
  ) {
    return undefined;
  }
  const sub = fromBase64url(encodedSub);
  return sub ? { sub, sessionId, proof } : undefined;
}

/** The access JWT (RFC 9068 claims): who, for which resource, with which scopes and role. */
async function accessToken(
  deps: TokenDeps,
  user: { sub: string; role: Role },
  session: Pick<Session, 'sessionId' | 'clientId' | 'audience' | 'scope' | 'authTime'>,
): Promise<string> {
  const now = seconds(deps.now());
  return signJwt(
    {
      iss: deps.issuer,
      sub: user.sub,
      aud: session.audience,
      client_id: session.clientId,
      scope: session.scope,
      role: user.role,
      sid: session.sessionId,
      auth_time: session.authTime,
      iat: now,
      exp: now + TTL.accessToken,
      jti: randomToken(12),
    },
    { key: await deps.signingKey(), type: JWT_TYPES.access },
  );
}

export interface NewSession {
  readonly user: User;
  readonly clientId: string;
  readonly audience: string;
  readonly scope: string;
  /** When the user signed in with Google, seconds since the epoch. */
  readonly authTime: number;
  /** Chosen in advance for a session that an authorization code starts. */
  readonly sessionId?: string;
}

/**
 * Starts a session and returns its first tokens. `undefined` if the session
 * may not start: its ID is taken, or was revoked before it began.
 */
export async function startSession(
  deps: TokenDeps,
  input: NewSession,
): Promise<TokenSet | undefined> {
  const now = seconds(deps.now());
  const sessionId = input.sessionId ?? randomToken(16);
  const proof = randomToken();
  const refreshToken = newRefreshToken(input.user.sub, sessionId, proof);
  const session: Session = {
    sub: input.user.sub,
    sessionId,
    clientId: input.clientId,
    audience: input.audience,
    scope: input.scope,
    tokenHash: sha256(refreshToken),
    refreshProofHash: sha256(proof),
    authTime: input.authTime,
    createdAt: now,
    lastUsedAt: now,
    expiresAt: now + TTL.refreshToken,
  };
  if (!(await deps.store.createSession(session))) return undefined;
  return {
    accessToken: await accessToken(deps, input.user, session),
    refreshToken,
    expiresIn: TTL.accessToken,
    scope: session.scope,
  };
}

export type RefreshFailure =
  | 'malformed'
  | 'unknown'
  | 'revoked'
  | 'expired'
  | 'wrong_client'
  /** An earlier token of the session was presented. The session is now over. */
  | 'reuse'
  | 'user_gone';

export type RefreshResult =
  | {
      readonly ok: true;
      readonly tokens: TokenSet;
      readonly sub: string;
      readonly sessionId: string;
    }
  | {
      readonly ok: false;
      readonly reason: RefreshFailure;
      readonly sub?: string;
      readonly sessionId?: string;
    };

/**
 * Exchanges a refresh token for a new access token and a new refresh token.
 * The old refresh token stops working at once. If it, or any earlier one, is
 * ever presented again, two parties hold tokens of the same session, so the
 * session is revoked and both must sign in again (OAuth 2.1 §4.3.1).
 */
export async function refreshSession(
  deps: TokenDeps,
  input: { refreshToken: string; clientId: string },
): Promise<RefreshResult> {
  const parsed = parseRefreshToken(input.refreshToken);
  if (!parsed) return { ok: false, reason: 'malformed' };
  const { sub, sessionId } = parsed;
  const fail = (reason: RefreshFailure): RefreshResult => ({ ok: false, reason, sub, sessionId });

  const now = seconds(deps.now());
  const session = await deps.store.getSession(sub, sessionId);
  if (!session) return fail('unknown');
  if (session.revokedAt !== undefined) return fail('revoked');
  if (session.expiresAt <= now) return fail('expired');
  if (session.clientId !== input.clientId) return fail('wrong_client');
  if (!safeEqual(sha256(parsed.proof), session.refreshProofHash)) return fail('unknown');

  const presented = sha256(input.refreshToken);
  if (!safeEqual(presented, session.tokenHash)) {
    await deps.store.revokeSession(sub, sessionId, 'reuse', now);
    return fail('reuse');
  }

  // The role is read here, so a change of role reaches the next access token.
  const user = await deps.store.touchUser(sub, deps.now());
  if (!user || user.deletedAt !== undefined) {
    await deps.store.revokeSession(sub, sessionId, 'user_gone', now);
    return fail('user_gone');
  }

  const refreshToken = newRefreshToken(sub, sessionId, parsed.proof);
  const rotated = await deps.store.rotateSession(sub, sessionId, {
    from: presented,
    to: sha256(refreshToken),
    now,
    expiresAt: now + TTL.refreshToken,
  });
  if (!rotated) {
    // Another request used this very token a moment ago.
    await deps.store.revokeSession(sub, sessionId, 'reuse', now);
    return fail('reuse');
  }

  return {
    ok: true,
    sub,
    sessionId,
    tokens: {
      accessToken: await accessToken(deps, user, session),
      refreshToken,
      expiresIn: TTL.accessToken,
      scope: session.scope,
    },
  };
}

/**
 * Ends the session a refresh token belongs to. Says nothing about whether the
 * token was good (RFC 7009): the caller learns the same either way. Access
 * tokens already issued run out by themselves within the hour.
 */
export async function revokeRefreshToken(
  deps: TokenDeps,
  input: { refreshToken: string; clientId?: string },
): Promise<{ sub: string; sessionId: string } | undefined> {
  const parsed = parseRefreshToken(input.refreshToken);
  if (!parsed) return undefined;
  const session = await deps.store.getSession(parsed.sub, parsed.sessionId);
  if (!session || session.revokedAt !== undefined) return undefined;
  if (input.clientId !== undefined && session.clientId !== input.clientId) return undefined;
  if (!safeEqual(sha256(parsed.proof), session.refreshProofHash)) return undefined;
  const current = safeEqual(sha256(input.refreshToken), session.tokenHash);
  await deps.store.revokeSession(
    parsed.sub,
    parsed.sessionId,
    current ? 'signed_out' : 'reuse',
    seconds(deps.now()),
  );
  return { sub: parsed.sub, sessionId: parsed.sessionId };
}
