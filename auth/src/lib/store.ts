import type { Role } from '../config';

/**
 * What auth keeps in the single table (DESIGN.md §2.5, §3.5). Times named `…At`
 * are ISO 8601 on a user and seconds since the epoch everywhere else, because
 * those are compared and feed DynamoDB's `ttl`.
 *
 * | Item           | PK                       | SK              |
 * | -------------- | ------------------------ | --------------- |
 * | User           | `USER#<google sub>`      | `PROFILE`       |
 * | Session        | `USER#<google sub>`      | `SESSION#<id>`  |
 * | OAuth client   | `OAUTHCLIENT#<id>`       | `CLIENT`        |
 * | Authorization code | `AUTHCODE#<sha256>`  | `AUTHCODE`      |
 */

/** A person, known by the `sub` Google gives them, which never changes. */
export interface User {
  readonly sub: string;
  readonly email: string;
  readonly name: string;
  readonly picture?: string;
  readonly role: Role;
  readonly createdAt: string;
  readonly lastSeenAt: string;
  /** Immutable public creator name, claimed separately from Google identity. */
  readonly username?: string;
  /** Set when the account is deactivated (DESIGN.md §2.3). Such a user cannot sign in. */
  readonly deletedAt?: string;
}

/** What Google told us about the person who just signed in. */
export interface GoogleIdentity {
  readonly sub: string;
  readonly email: string;
  readonly name: string;
  readonly picture?: string;
}

/** An MCP client that registered itself (RFC 7591). Public: it has no secret. */
export interface OAuthClient {
  readonly clientId: string;
  readonly clientName?: string;
  readonly redirectUris: readonly string[];
  readonly createdAt: number;
}

/** An authorization code we issued, stored by its hash, good for one use. */
export interface AuthorizationCode {
  readonly codeHash: string;
  readonly sub: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly scope: string;
  readonly audience: string;
  /** The session this code will start, chosen now so a replayed code can end it. */
  readonly sessionId: string;
  readonly authTime: number;
  readonly expiresAt: number;
}

export type RevocationReason = 'signed_out' | 'reuse' | 'code_replayed' | 'user_gone';

/**
 * One sign-in on one client: the chain of refresh tokens that began with it.
 * Only the hash of the newest refresh token is kept. Presenting any other
 * token of the chain ends the session.
 */
export interface Session {
  readonly sub: string;
  readonly sessionId: string;
  readonly clientId: string;
  readonly audience: string;
  readonly scope: string;
  readonly tokenHash: string;
  /** Hash of a stable random proof carried only by refresh tokens, never access JWTs. */
  readonly refreshProofHash: string;
  readonly authTime: number;
  readonly createdAt: number;
  readonly lastUsedAt: number;
  readonly expiresAt: number;
  readonly revokedAt?: number;
  readonly revokedReason?: RevocationReason;
}

export type Redemption =
  | { readonly outcome: 'redeemed'; readonly code: AuthorizationCode }
  /** The code was used before. Whatever it started must be ended. */
  | { readonly outcome: 'replayed'; readonly code: AuthorizationCode }
  | { readonly outcome: 'unknown' };

export interface AuthStore {
  /** Creates the user on their first sign-in, refreshes what Google says about them on every one. */
  signInUser(identity: GoogleIdentity, now: Date): Promise<User>;
  getUser(sub: string): Promise<User | undefined>;
  /** Records that the user was seen and returns them as stored now; `undefined` if there is none. */
  touchUser(sub: string, now: Date): Promise<User | undefined>;

  /** Stores a registration that expires at `expiresAt` unless `keepClient` is called. */
  createClient(client: OAuthClient, expiresAt: number): Promise<void>;
  getClient(clientId: string, now: number): Promise<OAuthClient | undefined>;
  /** Makes a registration permanent, once a sign-in through it has completed. */
  keepClient(clientId: string): Promise<void>;

  createAuthorizationCode(code: AuthorizationCode): Promise<void>;
  /** Marks the code used. Exactly one caller per code is ever told `redeemed`. */
  redeemAuthorizationCode(codeHash: string, now: number): Promise<Redemption>;

  /** `false` if a session with this ID exists or has been revoked already. */
  createSession(session: Session): Promise<boolean>;
  getSession(sub: string, sessionId: string): Promise<Session | undefined>;
  /**
   * Replaces the refresh token hash, only if it is still `from` and the session
   * is not revoked. `false` means someone else got there first.
   */
  rotateSession(
    sub: string,
    sessionId: string,
    change: {
      readonly from: string;
      readonly to: string;
      readonly now: number;
      readonly expiresAt: number;
    },
  ): Promise<boolean>;
  /** Ends a session, or bars one that has not started yet from ever starting. */
  revokeSession(
    sub: string,
    sessionId: string,
    reason: RevocationReason,
    now: number,
  ): Promise<void>;
}
