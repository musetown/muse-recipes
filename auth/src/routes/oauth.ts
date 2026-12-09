import {
  COOKIES,
  PATHS,
  type ResourceName,
  RESOURCE_PATHS,
  SCOPES,
  TTL,
  resourceUrl,
} from '../config';
import { randomToken, safeEqual, sha256 } from '../lib/encoding';
import {
  type AuthRequest,
  type AuthResponse,
  formBody,
  isSameOrigin,
  json,
  jsonBody,
  noContent,
  oauthError,
  problem,
  redirect,
  withQuery,
} from '../lib/http';
import { JWT_TYPES } from '../lib/jwt';
import { isCodeChallenge, verifiesChallenge } from '../lib/pkce';
import type { OAuthClient } from '../lib/store';
import { type TokenSet, refreshSession, revokeRefreshToken, startSession } from '../lib/tokens';
import { type AuthDeps, clearConsentCookie, errorPage, seconds, unseal } from './context';
import { type PendingConsent, beginGoogleSignIn, logRefreshFailure } from './web';

/**
 * The OAuth 2.1 authorization server that MCP clients sign users in through
 * (DESIGN.md §2.2), as the MCP authorization spec of 2025-06-18 asks:
 *
 * - metadata for the server (RFC 8414) and for each resource (RFC 9728);
 * - dynamic client registration (RFC 7591), because the onboarding prompt
 *   names only a URL, so no client is known to us in advance;
 * - the authorization-code grant with PKCE (S256, required) and resource
 *   indicators (RFC 8707), and the refresh-token grant.
 *
 * Every client is public: none can keep a secret, so none is given one.
 */

/**
 * Metadata, registration, token and revocation are called by scripts, some of
 * them in browsers on other origins. None of the four reads a cookie, so any
 * origin may call them.
 */
export const CORS = { 'access-control-allow-origin': '*' } as const;

export function preflight(): AuthResponse {
  return noContent({
    headers: {
      ...CORS,
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'authorization, content-type, mcp-protocol-version',
      'access-control-max-age': '86400',
    },
  });
}

/** `GET /.well-known/oauth-authorization-server` (RFC 8414). */
export function serverMetadata(deps: AuthDeps): AuthResponse {
  const at = (path: string) => `${deps.issuer}${path}`;
  return json(
    200,
    {
      issuer: deps.issuer,
      authorization_endpoint: at(PATHS.authorize),
      token_endpoint: at(PATHS.token),
      registration_endpoint: at(PATHS.register),
      revocation_endpoint: at(PATHS.revoke),
      scopes_supported: SCOPES,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      authorization_response_iss_parameter_supported: true,
    },
    { headers: CORS },
  );
}

/** `GET /.well-known/oauth-protected-resource[/mcp|/api]` (RFC 9728). */
export function resourceMetadata(deps: AuthDeps, resource: ResourceName): AuthResponse {
  return json(
    200,
    {
      resource: resourceUrl(deps.issuer, resource),
      authorization_servers: [deps.issuer],
      scopes_supported: SCOPES,
      bearer_methods_supported: ['header'],
    },
    { headers: CORS },
  );
}

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

function parseRedirectUri(value: unknown): URL | undefined {
  if (typeof value !== 'string' || value.length > 512 || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  if (url.hash !== '' || url.username !== '' || url.password !== '') return undefined;
  // HTTPS anywhere, or plain HTTP to this same machine for an app running
  // there (RFC 8252 §7.3). No other scheme: the consent page navigates to this
  // URL, and `javascript:` and its relatives must never get that far.
  if (url.protocol === 'https:') return url;
  return url.protocol === 'http:' && LOOPBACK_HOSTS.includes(url.hostname) ? url : undefined;
}

/**
 * Whether `requested` is one of the client's registered redirect URIs: the
 * same string, or for a loopback address the same but for the port, which an
 * app may only learn when it starts listening (RFC 8252 §7.3).
 */
function isRegisteredRedirect(client: OAuthClient, requested: string): boolean {
  const url = parseRedirectUri(requested);
  if (!url) return false;
  const loopback = url.protocol === 'http:';
  const withoutPort = (uri: URL) => {
    const copy = new URL(uri);
    copy.port = '';
    return copy.toString();
  };
  return client.redirectUris.some((registered) => {
    if (registered === requested) return true;
    const known = parseRedirectUri(registered);
    return (
      loopback &&
      known?.protocol === 'http:' &&
      known.hostname === url.hostname &&
      withoutPort(known) === withoutPort(url)
    );
  });
}

function subsetOf(value: unknown, allowed: readonly string[]): value is string[] {
  return Array.isArray(value) && value.every((item) => allowed.includes(item as string));
}

/** `POST /api/auth/register` (RFC 7591). */
export async function register(deps: AuthDeps, request: AuthRequest): Promise<AuthResponse> {
  const refuse = (error: string, description: string) => oauthError(400, error, description, CORS);
  const metadata = request.body.length <= 8192 ? jsonBody(request) : undefined;
  if (!metadata) {
    return refuse(
      'invalid_client_metadata',
      'Send client metadata as a JSON object of 8 KB or less.',
    );
  }

  const redirectUris = metadata.redirect_uris;
  if (
    !Array.isArray(redirectUris) ||
    redirectUris.length < 1 ||
    redirectUris.length > 5 ||
    !redirectUris.every((uri) => parseRedirectUri(uri))
  ) {
    return refuse(
      'invalid_redirect_uri',
      'redirect_uris must hold 1 to 5 URIs, each https:// or http:// on localhost, ' +
        'without a fragment, at most 512 characters.',
    );
  }
  const method = metadata.token_endpoint_auth_method;
  if (method !== undefined && method !== 'none') {
    return refuse(
      'invalid_client_metadata',
      'Only public clients are supported: token_endpoint_auth_method must be "none".',
    );
  }
  const grantTypes = metadata.grant_types;
  if (
    grantTypes !== undefined &&
    !(
      subsetOf(grantTypes, ['authorization_code', 'refresh_token']) &&
      grantTypes.includes('authorization_code')
    )
  ) {
    return refuse(
      'invalid_client_metadata',
      'grant_types may hold authorization_code and refresh_token only.',
    );
  }
  const responseTypes = metadata.response_types;
  if (responseTypes !== undefined && !subsetOf(responseTypes, ['code'])) {
    return refuse('invalid_client_metadata', 'response_types may hold code only.');
  }

  // The name is shown to the user on the consent page, as the client's own
  // claim. Printable text only, and short.
  const clientName =
    typeof metadata.client_name === 'string'
      ? metadata.client_name
          .replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}]/gu, '')
          .trim()
          .slice(0, 80) || undefined
      : undefined;

  const now = seconds(deps.now());
  const client: OAuthClient = {
    clientId: `mrc_${randomToken(16)}`,
    clientName,
    redirectUris: redirectUris as string[],
    createdAt: now,
  };
  await deps.store.createClient(client, now + TTL.unusedClient);
  deps.log({ level: 'info', event: 'auth.client.registered', clientId: client.clientId });

  return json(
    201,
    {
      client_id: client.clientId,
      client_id_issued_at: now,
      ...(clientName === undefined ? {} : { client_name: clientName }),
      redirect_uris: client.redirectUris,
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    },
    { headers: CORS },
  );
}

/** The resource a `resource` parameter names, if it is one of ours. Absent means the MCP server. */
function audienceFor(deps: AuthDeps, resource: string | null): string | undefined {
  if (resource === null) return resourceUrl(deps.issuer, 'mcp');
  const wanted = resource.replace(/\/$/, '');
  return (Object.keys(RESOURCE_PATHS) as ResourceName[])
    .map((name) => resourceUrl(deps.issuer, name))
    .find((url) => url === wanted);
}

/** `GET /api/auth/authorize`: an MCP client sends the user's browser here. */
export async function authorize(deps: AuthDeps, request: AuthRequest): Promise<AuthResponse> {
  const query = request.query;
  const clientId = query.get('client_id');
  const redirectUri = query.get('redirect_uri');

  // Until the client and its redirect URI are known to be genuine, an error
  // must not be sent there: it is shown to the user instead (OAuth 2.1 §4.1.2.1).
  const client =
    clientId && clientId.length <= 64
      ? await deps.store.getClient(clientId, seconds(deps.now()))
      : undefined;
  if (!client) return errorPage(deps, 'unknown_client');
  if (!redirectUri || !isRegisteredRedirect(client, redirectUri)) {
    return errorPage(deps, 'invalid_request');
  }

  const clientState = query.get('state') ?? undefined;
  const refuse = (error: string, description: string): AuthResponse =>
    redirect(
      withQuery(redirectUri, {
        error,
        error_description: description,
        state: clientState,
        iss: deps.issuer,
      }),
    );

  if (clientState !== undefined && clientState.length > 512) {
    return errorPage(deps, 'invalid_request');
  }
  if (query.get('response_type') !== 'code') {
    return refuse('unsupported_response_type', 'response_type must be code.');
  }
  const challenge = query.get('code_challenge');
  if (!challenge || !isCodeChallenge(challenge) || query.get('code_challenge_method') !== 'S256') {
    return refuse('invalid_request', 'PKCE is required: send code_challenge with method S256.');
  }
  const requested = (query.get('scope') ?? '').split(' ').filter(Boolean);
  if (!requested.every((scope) => (SCOPES as readonly string[]).includes(scope))) {
    return refuse('invalid_scope', `Supported scopes: ${SCOPES.join(' ')}.`);
  }
  const audience = audienceFor(deps, query.get('resource'));
  if (!audience) return refuse('invalid_target', 'resource must be the MCP server or the API.');

  return beginGoogleSignIn(deps, {
    flow: 'mcp',
    clientId: client.clientId,
    clientName: client.clientName,
    redirectUri,
    codeChallenge: challenge,
    // A client that names no scope gets them all; the user sees the list either way.
    scope: (requested.length > 0
      ? SCOPES.filter((scope) => requested.includes(scope))
      : SCOPES
    ).join(' '),
    clientState,
    audience,
  });
}

/** `GET /api/auth/consent`: what the connect page shows the user. */
export async function pendingConsent(deps: AuthDeps, request: AuthRequest): Promise<AuthResponse> {
  const pending = await unseal<PendingConsent>(
    deps,
    JWT_TYPES.consent,
    request.cookies[COOKIES.consent],
  );
  if (!pending) {
    return problem(
      404,
      'no_pending_request',
      'Nothing is waiting for an answer.',
      request.requestId,
    );
  }
  const target = new URL(pending.redirectUri);
  return json(200, {
    client: {
      // What the client calls itself, which nobody has checked ...
      name: pending.clientName ?? null,
      // ... and where the user will really be sent, which is certain.
      redirect_host: target.host,
      on_this_device: target.protocol === 'http:',
    },
    scopes: pending.scope.split(' '),
    user: { name: pending.name, email: pending.email },
    csrf: pending.csrf,
  });
}

/** `POST /api/auth/consent`: the user's answer. Only "allow" produces a code. */
export async function decideConsent(deps: AuthDeps, request: AuthRequest): Promise<AuthResponse> {
  if (!isSameOrigin(request, deps.issuer)) {
    return problem(
      403,
      'forbidden_origin',
      'This request must come from the site.',
      request.requestId,
    );
  }
  const pending = await unseal<PendingConsent>(
    deps,
    JWT_TYPES.consent,
    request.cookies[COOKIES.consent],
  );
  const answer = jsonBody(request);
  if (!pending) {
    return problem(
      404,
      'no_pending_request',
      'Nothing is waiting for an answer.',
      request.requestId,
    );
  }
  const decision = answer?.decision;
  if (
    typeof answer?.csrf !== 'string' ||
    !safeEqual(answer.csrf, pending.csrf) ||
    (decision !== 'allow' && decision !== 'deny')
  ) {
    return problem(
      400,
      'invalid_request',
      'Send {"decision": "allow" | "deny", "csrf"}.',
      request.requestId,
    );
  }

  const answerTo = (parameters: Record<string, string | undefined>) =>
    json(
      200,
      {
        redirect_to: withQuery(pending.redirectUri, {
          ...parameters,
          state: pending.clientState,
          iss: deps.issuer,
        }),
      },
      { cookies: [clearConsentCookie()] },
    );

  if (decision === 'deny') {
    deps.log({
      level: 'info',
      event: 'auth.consent.denied',
      sub: pending.sub,
      clientId: pending.clientId,
    });
    return answerTo({ error: 'access_denied' });
  }

  const code = randomToken();
  const now = seconds(deps.now());
  await deps.store.createAuthorizationCode({
    codeHash: sha256(code),
    sub: pending.sub,
    clientId: pending.clientId,
    redirectUri: pending.redirectUri,
    codeChallenge: pending.codeChallenge,
    scope: pending.scope,
    audience: pending.audience,
    sessionId: randomToken(16),
    authTime: pending.authTime,
    expiresAt: now + TTL.authorizationCode,
  });
  deps.log({
    level: 'info',
    event: 'auth.consent.allowed',
    sub: pending.sub,
    clientId: pending.clientId,
  });
  return answerTo({ code });
}

function tokenResponse(tokens: TokenSet): AuthResponse {
  return json(
    200,
    {
      access_token: tokens.accessToken,
      token_type: 'Bearer',
      expires_in: tokens.expiresIn,
      refresh_token: tokens.refreshToken,
      scope: tokens.scope,
    },
    { headers: { ...CORS, pragma: 'no-cache' } },
  );
}

/** Our codes are 32 random bytes in base64url. Anything else is refused without a lookup. */
const CODE = /^[A-Za-z0-9_-]{43}$/;

/** `POST /api/auth/token`: the authorization-code and refresh-token grants. */
export async function token(deps: AuthDeps, request: AuthRequest): Promise<AuthResponse> {
  const refuse = (error: string, description: string) => oauthError(400, error, description, CORS);
  // One answer for every way a code or refresh token can be wrong, so the
  // reply does not help anyone work out which part was right.
  const invalidGrant = () => refuse('invalid_grant', 'The code or refresh token is not valid.');

  const form = formBody(request);
  if (!form) {
    return refuse('invalid_request', 'Send the request as application/x-www-form-urlencoded.');
  }
  const clientId = form.get('client_id');
  if (!clientId) return refuse('invalid_request', 'client_id is required.');
  const now = seconds(deps.now());

  switch (form.get('grant_type')) {
    case 'authorization_code': {
      const code = form.get('code');
      const verifier = form.get('code_verifier');
      const redirectUri = form.get('redirect_uri');
      if (!code || !verifier || !redirectUri) {
        return refuse('invalid_request', 'code, code_verifier and redirect_uri are required.');
      }
      if (!CODE.test(code)) return invalidGrant();

      const redemption = await deps.store.redeemAuthorizationCode(sha256(code), now);
      if (redemption.outcome === 'unknown') return invalidGrant();
      const issued = redemption.code;
      if (redemption.outcome === 'replayed') {
        // A code used twice was seen by two parties. End what the first use
        // started (OAuth 2.1 §4.1.3).
        await deps.store.revokeSession(issued.sub, issued.sessionId, 'code_replayed', now);
        deps.log({
          level: 'warn',
          event: 'auth.code.replayed',
          sub: issued.sub,
          clientId: issued.clientId,
          sessionId: issued.sessionId,
        });
        return invalidGrant();
      }

      const resource = form.get('resource');
      if (
        issued.expiresAt <= now ||
        issued.clientId !== clientId ||
        issued.redirectUri !== redirectUri ||
        !verifiesChallenge(verifier, issued.codeChallenge) ||
        (resource !== null && audienceFor(deps, resource) !== issued.audience)
      ) {
        return invalidGrant();
      }
      const user = await deps.store.getUser(issued.sub);
      if (!user || user.deletedAt !== undefined) return invalidGrant();

      const tokens = await startSession(deps, {
        user,
        clientId,
        audience: issued.audience,
        scope: issued.scope,
        authTime: issued.authTime,
        sessionId: issued.sessionId,
      });
      if (!tokens) return invalidGrant();
      await deps.store.keepClient(clientId);
      deps.log({
        level: 'info',
        event: 'auth.token.issued',
        sub: user.sub,
        clientId,
        sessionId: issued.sessionId,
      });
      return tokenResponse(tokens);
    }

    case 'refresh_token': {
      const refreshToken = form.get('refresh_token');
      if (!refreshToken) return refuse('invalid_request', 'refresh_token is required.');
      const result = await refreshSession(deps, { refreshToken, clientId });
      if (!result.ok) {
        logRefreshFailure(deps, result);
        return invalidGrant();
      }
      return tokenResponse(result.tokens);
    }

    default:
      return refuse(
        'unsupported_grant_type',
        'grant_type must be authorization_code or refresh_token.',
      );
  }
}

/** `POST /api/auth/revoke` (RFC 7009): ends the session a refresh token belongs to. */
export async function revoke(deps: AuthDeps, request: AuthRequest): Promise<AuthResponse> {
  const form = formBody(request);
  const refreshToken = form?.get('token');
  if (!form || !refreshToken) {
    return oauthError(400, 'invalid_request', 'Send token as a form field.', CORS);
  }
  const revoked = await revokeRefreshToken(deps, {
    refreshToken,
    clientId: form.get('client_id') ?? undefined,
  });
  if (revoked) deps.log({ level: 'info', event: 'auth.token.revoked', ...revoked });
  // 200 whether or not the token meant anything (RFC 7009 §2.2).
  return json(200, {}, { headers: CORS });
}
