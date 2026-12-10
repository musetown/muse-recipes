import { PATHS, type ResourceName, RESOURCE_PATHS } from './config';
import { type AuthRequest, type AuthResponse, problem } from './lib/http';
import { ConfigurationError } from './lib/secrets';
import type { AuthDeps } from './routes/context';
import {
  CORS,
  authorize,
  decideConsent,
  pendingConsent,
  preflight,
  register,
  resourceMetadata,
  revoke,
  serverMetadata,
  token,
} from './routes/oauth';
import { googleCallback, login, logout, refresh, session } from './routes/web';
import { adminCallback, adminGrant, adminLogin } from './routes/admin';

type Route = (deps: AuthDeps, request: AuthRequest) => AuthResponse | Promise<AuthResponse>;

const resource =
  (name: ResourceName): Route =>
  (deps) =>
    resourceMetadata(deps, name);

/** Every route auth answers, as `METHOD path`. Anything else is a 404. */
const ROUTES: Readonly<Record<string, Route>> = {
  [`GET ${PATHS.login}`]: login,
  [`GET ${PATHS.googleCallback}`]: googleCallback,
  [`GET ${PATHS.session}`]: session,
  [`POST ${PATHS.refresh}`]: refresh,
  [`POST ${PATHS.logout}`]: logout,
  [`GET ${PATHS.adminLogin}`]: adminLogin,
  [`GET ${PATHS.adminGrant}`]: adminGrant,
  [`GET ${PATHS.adminCallback}`]: adminCallback,

  [`GET ${PATHS.serverMetadata}`]: serverMetadata,
  // A client that was not pointed at a resource's own document asks at the
  // root; the MCP server is the one it means.
  [`GET ${PATHS.resourceMetadata}`]: resource('mcp'),
  ...Object.fromEntries(
    (Object.keys(RESOURCE_PATHS) as ResourceName[]).map((name) => [
      `GET ${PATHS.resourceMetadata}/${name}`,
      resource(name),
    ]),
  ),
  [`POST ${PATHS.register}`]: register,
  [`GET ${PATHS.authorize}`]: authorize,
  [`GET ${PATHS.consent}`]: pendingConsent,
  [`POST ${PATHS.consent}`]: decideConsent,
  [`POST ${PATHS.token}`]: token,
  [`POST ${PATHS.revoke}`]: revoke,
};

/** Paths other origins may call from a browser (see `CORS`); these answer a preflight. */
const CROSS_ORIGIN_PATHS: readonly string[] = [
  PATHS.serverMetadata,
  PATHS.resourceMetadata,
  ...Object.keys(RESOURCE_PATHS).map((name) => `${PATHS.resourceMetadata}/${name}`),
  PATHS.register,
  PATHS.token,
  PATHS.revoke,
];

/**
 * The auth service as a function from request to response. `handler.ts` puts
 * it behind Lambda; the tests call it directly.
 */
export function createAuthApp(deps: AuthDeps): (request: AuthRequest) => Promise<AuthResponse> {
  const respond = async (request: AuthRequest): Promise<AuthResponse> => {
    if (request.method === 'OPTIONS' && CROSS_ORIGIN_PATHS.includes(request.path)) {
      return preflight();
    }
    const route = ROUTES[`${request.method} ${request.path}`];
    if (!route) {
      return problem(404, 'not_found', 'No such auth endpoint.', request.requestId);
    }
    try {
      return await route(deps, request);
    } catch (error) {
      const headers = CROSS_ORIGIN_PATHS.includes(request.path) ? CORS : {};
      if (error instanceof ConfigurationError) {
        // A deploy input is missing. Says which, never what it holds.
        deps.log({ level: 'error', event: 'auth.not_configured', message: error.message });
        return problem(503, 'not_configured', 'Sign-in is not set up yet.', request.requestId, {
          headers,
        });
      }
      deps.log({
        level: 'error',
        event: 'auth.failed',
        // Dependency errors can echo requests, credentials or personal data.
        // Keep unexpected exceptions out of logs entirely.
      });
      return problem(500, 'internal_error', 'Something went wrong.', request.requestId, {
        headers,
      });
    }
  };

  return async (request) => {
    const response = await respond(request);
    deps.log({
      level: 'info',
      event: 'auth.request',
      method: `${request.method} ${request.path}` in ROUTES ? request.method : undefined,
      // A known path, or nothing: an unknown one is whatever the caller typed.
      path: `${request.method} ${request.path}` in ROUTES ? request.path : undefined,
      status: response.status,
    });
    return {
      ...response,
      headers: { ...response.headers, 'x-request-id': request.requestId },
    };
  };
}
