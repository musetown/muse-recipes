import { ROLES, type ResourceName, type Role, type Scope, PATHS, resourceUrl } from './config';
import { JWT_TYPES, JwtError, verifyJwt } from './lib/jwt';

/**
 * Verifies the access JWTs that `auth` issues. This is what the API and the
 * MCP server use to decide who is calling (DESIGN.md §2.2, §3.6); it does no
 * I/O beyond what it is handed, so both Lambdas share it.
 */

/** Who is calling, as their access token says. */
export interface Principal {
  /** The user's ID: their Google `sub`. */
  readonly sub: string;
  readonly role: Role;
  readonly scopes: readonly string[];
  readonly sessionId: string;
  readonly clientId: string;
  /** Seconds since the epoch. */
  readonly expiresAt: number;
}

export type AuthErrorCode =
  'missing_token' | 'invalid_token' | 'insufficient_scope' | 'insufficient_role';

/** A refusal: 401 when we do not know who is calling, 403 when we do and they may not. */
export class AuthError extends Error {
  readonly status: 401 | 403;

  constructor(
    readonly code: AuthErrorCode,
    /** The scope or role that was needed, for a 403. */
    readonly required?: string,
  ) {
    super(code);
    this.name = 'AuthError';
    this.status = code === 'missing_token' || code === 'invalid_token' ? 401 : 403;
  }
}

/** Reads of our table that `verifyCurrent` needs. `AuthStore` satisfies it. */
export interface CurrentState {
  getUser(sub: string): Promise<{ role: Role; deletedAt?: string } | undefined>;
  getSession(
    sub: string,
    sessionId: string,
  ): Promise<{ revokedAt?: number; expiresAt: number } | undefined>;
}

export interface GuardDeps {
  /** `https://muse-recipes.com`. */
  readonly issuer: string;
  /** The HS256 key, e.g. from `signingKeyFromSsm`. */
  readonly signingKey: () => Promise<string>;
  readonly now?: () => Date;
  /** Needed by `verifyCurrent` only. */
  readonly current?: CurrentState;
}

export interface Guard {
  /**
   * Checks signature, type, issuer, audience and expiry, with no lookup. The
   * token is trusted for what it says until it expires (at most an hour), even
   * if the session was revoked or the role changed in the meantime.
   */
  verify(token: string | undefined, resource: ResourceName): Promise<Principal>;
  /**
   * `verify`, then two reads: the session must still be live, and the role is
   * the one stored now, not the one in the token. Use it wherever a role is
   * what grants the action (review, takedown, administration).
   */
  verifyCurrent(token: string | undefined, resource: ResourceName): Promise<Principal>;
}

function isRole(value: unknown): value is Role {
  return (ROLES as readonly unknown[]).includes(value);
}

export function createGuard(deps: GuardDeps): Guard {
  const now = deps.now ?? (() => new Date());

  const verify = async (token: string | undefined, resource: ResourceName): Promise<Principal> => {
    if (!token) throw new AuthError('missing_token');
    const key = await deps.signingKey();
    let claims;
    try {
      claims = verifyJwt(token, {
        key,
        type: JWT_TYPES.access,
        issuer: deps.issuer,
        audience: resourceUrl(deps.issuer, resource),
        now: Math.floor(now().getTime() / 1000),
      });
    } catch (error) {
      if (error instanceof JwtError) throw new AuthError('invalid_token');
      throw error;
    }
    const { sub, role, scope, sid, client_id: clientId, exp } = claims;
    if (
      typeof sub !== 'string' ||
      !isRole(role) ||
      typeof scope !== 'string' ||
      typeof sid !== 'string' ||
      typeof clientId !== 'string' ||
      typeof exp !== 'number'
    ) {
      throw new AuthError('invalid_token');
    }
    return {
      sub,
      role,
      scopes: scope.split(' ').filter(Boolean),
      sessionId: sid,
      clientId,
      expiresAt: exp,
    };
  };

  const verifyCurrent = async (
    token: string | undefined,
    resource: ResourceName,
  ): Promise<Principal> => {
    if (!deps.current) throw new Error('verifyCurrent needs GuardDeps.current');
    const principal = await verify(token, resource);
    const [session, user] = await Promise.all([
      deps.current.getSession(principal.sub, principal.sessionId),
      deps.current.getUser(principal.sub),
    ]);
    const live =
      session !== undefined &&
      session.revokedAt === undefined &&
      session.expiresAt > Math.floor(now().getTime() / 1000);
    if (!live || !user || user.deletedAt !== undefined) throw new AuthError('invalid_token');
    return { ...principal, role: user.role };
  };

  return { verify, verifyCurrent };
}

/** The token of an `Authorization: Bearer …` header, if that is what the header is. */
export function bearerToken(authorization: string | undefined): string | undefined {
  const match = /^Bearer +([A-Za-z0-9._~+/-]+=*)$/i.exec(authorization?.trim() ?? '');
  return match?.[1];
}

export function hasScope(principal: Principal, scope: Scope): boolean {
  return principal.scopes.includes(scope);
}

/** Roles nest: an admin is a reviewer, and a reviewer is a user. */
export function hasRole(principal: Principal, role: Role): boolean {
  return ROLES.indexOf(principal.role) >= ROLES.indexOf(role);
}

export function requireScope(principal: Principal, scope: Scope): void {
  if (!hasScope(principal, scope)) throw new AuthError('insufficient_scope', scope);
}

export function requireRole(principal: Principal, role: Role): void {
  if (!hasRole(principal, role)) throw new AuthError('insufficient_role', role);
}

/**
 * The `WWW-Authenticate` header for a refusal (RFC 6750 §3, RFC 9728 §5.1). It
 * tells an MCP client where the resource's metadata is, which is how it finds
 * the authorization server and starts signing the user in.
 */
export function wwwAuthenticate(issuer: string, resource: ResourceName, error?: AuthError): string {
  const parameters = [
    `resource_metadata="${issuer}${PATHS.resourceMetadata}/${resource}"`,
    // A request with no token gets no error code: nothing was wrong with it.
    ...(error?.code === 'invalid_token' ? ['error="invalid_token"'] : []),
    ...(error?.status === 403 ? ['error="insufficient_scope"'] : []),
    ...(error?.code === 'insufficient_scope' && error.required
      ? [`scope="${error.required}"`]
      : []),
  ];
  return `Bearer ${parameters.join(', ')}`;
}
