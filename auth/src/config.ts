/**
 * The fixed facts of Muse Recipes auth (DESIGN.md §2.2, §3.6): paths, names,
 * lifetimes and scopes. Constants only and no imports, so `infra/`, `api/` and
 * `mcp/` can all read the same values.
 */

/** Every auth endpoint lives under this prefix; CloudFront sends `/api/*` to the HTTP API. */
export const AUTH_PATH_PREFIX = '/api/auth';

export const PATHS = {
  /** Web sign-in: redirects to Google. `?return_to=/path` chooses where to land afterwards. */
  login: `${AUTH_PATH_PREFIX}/login`,
  /** Where Google sends the browser back. This is the redirect URI on the Google OAuth client. */
  googleCallback: `${AUTH_PATH_PREFIX}/google/callback`,
  /** Who the web session cookie belongs to. */
  session: `${AUTH_PATH_PREFIX}/session`,
  /** Rotates the web session's refresh cookie. */
  refresh: `${AUTH_PATH_PREFIX}/refresh`,
  logout: `${AUTH_PATH_PREFIX}/logout`,
  /** OAuth 2.1 authorization endpoint, for MCP clients. */
  authorize: `${AUTH_PATH_PREFIX}/authorize`,
  /** What the consent page reads and answers. */
  consent: `${AUTH_PATH_PREFIX}/consent`,
  token: `${AUTH_PATH_PREFIX}/token`,
  /** Dynamic client registration (RFC 7591). */
  register: `${AUTH_PATH_PREFIX}/register`,
  revoke: `${AUTH_PATH_PREFIX}/revoke`,
  /** RFC 8414 metadata. The issuer has no path, so this is at the root. */
  serverMetadata: '/.well-known/oauth-authorization-server',
  /** RFC 9728 metadata; `/mcp` and `/api` are appended for each resource. */
  resourceMetadata: '/.well-known/oauth-protected-resource',
  /** The static page that asks the user to allow an MCP client, and shows sign-in errors. */
  connectPage: '/connect.html',
  /** Admin console sign-in, on the admin host: remembers a state and goes to `adminGrant`. */
  adminLogin: `${AUTH_PATH_PREFIX}/admin/login`,
  /** On the site's own host: turns an admin's web session into a one-minute grant. */
  adminGrant: `${AUTH_PATH_PREFIX}/admin/grant`,
  /** On the admin host: trades the grant for that host's own session cookies. */
  adminCallback: `${AUTH_PATH_PREFIX}/admin/callback`,
} as const;

/**
 * The admin console's origin, `https://admin.ohhana.ai`. Session cookies are
 * host-only, so the console has its own, obtained from the site's sign-in
 * through `adminLogin` → `adminGrant` → `adminCallback`.
 */
export function adminOrigin(issuer: string): string {
  return issuer.replace('://', '://admin.');
}

/** Origins whose pages may make cookie-authenticated writes: the site and the admin console. */
export function isTrustedOrigin(origin: string | undefined, issuer: string): boolean {
  return origin !== undefined && (origin === issuer || origin === adminOrigin(issuer));
}

/** CloudFront path pattern that reaches both metadata documents and nothing else. */
export const WELL_KNOWN_PATH_PATTERN = '/.well-known/oauth-*';

/**
 * The two things a token can be for. A token names exactly one as its `aud`,
 * and each resource accepts only its own (MCP authorization spec; RFC 8707).
 */
export const RESOURCE_PATHS = { mcp: '/mcp', api: '/api' } as const;
export type ResourceName = keyof typeof RESOURCE_PATHS;

/** The audience value for a resource, e.g. `https://ohhana.ai/mcp`. */
export function resourceUrl(issuer: string, resource: ResourceName): string {
  return `${issuer}${RESOURCE_PATHS[resource]}`;
}

/** DESIGN.md §2.2. Browsing needs none of them. */
export const SCOPES = [
  'recipes:read',
  'recipes:install',
  'recipes:create',
  'recipes:rate',
] as const;
export type Scope = (typeof SCOPES)[number];

/** Each role includes the ones before it. Stored on the user's item in our table. */
export const ROLES = ['user', 'reviewer', 'admin'] as const;
export type Role = (typeof ROLES)[number];

/** The `client_id` of the site's own sign-in. Registered clients get a random one. */
export const WEB_CLIENT_ID = 'web';

/** Lifetimes, in seconds. */
export const TTL = {
  /** Access JWT. Short, because it cannot be revoked: it is verified without a lookup. */
  accessToken: 60 * 60,
  /** Refresh token, counted from its last use: a session lasts while it is used every 90 days. */
  refreshToken: 90 * 24 * 60 * 60,
  /** Our authorization code, from consent to the client's token request. */
  authorizationCode: 2 * 60,
  /** The round trip to Google, and the consent page after it. */
  signIn: 10 * 60,
  /** A registered client that never completes a sign-in is deleted after this long. */
  unusedClient: 30 * 24 * 60 * 60,
  /** From the site's grant redirect to the admin host's callback: one redirect. */
  adminGrant: 60,
  /** How long a Lambda keeps a secret it read from Parameter Store before reading it again. */
  secretCache: 5 * 60,
} as const;

/**
 * Cookie names. `__Host-` cookies are Secure, host-only and Path=/, enforced by
 * the browser; `__Secure-` ones are Secure and carry a narrower Path. All are
 * HttpOnly.
 */
export const COOKIES = {
  /** The access JWT, for the site's own API calls. SameSite=Lax. */
  access: '__Host-mr_at',
  /** The refresh token. Sent to the auth endpoints only. SameSite=Strict. */
  refresh: '__Secure-mr_rt',
  /** State of the round trip to Google. SameSite=Lax, so it comes back with the redirect. */
  transaction: '__Host-mr_tx',
  /** The MCP client request waiting for the user's answer. SameSite=Strict. */
  consent: '__Secure-mr_consent',
  /** State of the admin console's sign-in hand-off. SameSite=Lax, set on the admin host. */
  adminState: '__Host-mr_adm',
} as const;

/**
 * Deploy inputs kept in SSM Parameter Store as SecureStrings (DESIGN.md §3.10).
 * They are created by hand before the first sign-in: CloudFormation cannot
 * create a SecureString, and a secret must not pass through a template.
 */
export const PARAMETERS = {
  /** At least 32 random bytes; signs every JWT and cookie we issue (HS256). */
  signingKey: '/muse-recipes/prod/auth/signing-key',
  /** Client secret of the Google OAuth client. */
  googleClientSecret: '/muse-recipes/prod/auth/google-client-secret',
} as const;

/** Environment variables of the auth Lambda, set by `infra/`. */
export const ENV = {
  issuer: 'AUTH_ISSUER',
  tableName: 'TABLE_NAME',
  googleClientId: 'GOOGLE_CLIENT_ID',
  signingKeyParameter: 'SIGNING_KEY_PARAMETER',
  googleClientSecretParameter: 'GOOGLE_CLIENT_SECRET_PARAMETER',
} as const;

/** DynamoDB actions the auth Lambda uses, on the one table. Nothing scans, queries or deletes. */
export const TABLE_ACTIONS = [
  'dynamodb:GetItem',
  'dynamodb:PutItem',
  'dynamodb:UpdateItem',
] as const;

/** Registration is anonymous and writes an item, so it is throttled far below the API's default. */
export const REGISTER_THROTTLE = { rateLimit: 1, burstLimit: 5 } as const;

/**
 * Partition-key families each product Lambda may touch in the table, by IAM
 * `dynamodb:LeadingKeys` (each becomes `<family>*`). A family missing here is
 * AccessDenied in production only, so `api/test` runs the product code against
 * a table fake that enforces these same lists.
 *
 * - api / mcp: item writes (Put, Update, Delete, ConditionCheck). Reads are not scoped.
 * - purge: reads and writes on the base table (GetItem, Query, PutItem, DeleteItem).
 * - moderation: reads and rewrites a queued version row (GetItem, PutItem).
 */
const PRODUCT_PARTITIONS = [
  'RATE#',
  'USER#',
  'USERNAME#',
  'TEMPLATE#',
  'SHORT#',
  'ANON_INSTALL#',
] as const;
export const TABLE_PARTITIONS = {
  api: [...PRODUCT_PARTITIONS, 'DELETION#'],
  mcp: [...PRODUCT_PARTITIONS],
  purge: ['USER#', 'USERNAME#', 'TEMPLATE#', 'DELETION#', 'ANON_INSTALL#'],
  moderation: ['TEMPLATE#'],
} as const satisfies Record<string, readonly string[]>;
export type TableRole = keyof typeof TABLE_PARTITIONS;
