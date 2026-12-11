import { COOKIES, isTrustedOrigin, type Role, type Scope } from './config';
import { AuthError, bearerToken, type Guard, requireRole, requireScope } from './guard';
import { parseCookies } from './lib/cookies';

export interface ApiAuthRequest {
  method: string;
  headers: Record<string, string | undefined>;
  cookies?: string[];
}

/** Cookie writes require an exact Origin (the site's or the admin console's); Bearer requests never fall back to cookies. */
export async function authorizeApi(
  guard: Guard,
  issuer: string,
  request: ApiAuthRequest,
  requirement: { scope?: Scope; role?: Role } = {},
) {
  const headers = Object.fromEntries(
    Object.entries(request.headers).map(([key, value]) => [key.toLowerCase(), value]),
  );
  const bearer = headers.authorization !== undefined;
  const token = bearer
    ? bearerToken(headers.authorization)
    : parseCookies(
        (request.cookies ?? [headers.cookie ?? '']).flatMap((value) => value.split(';')),
      )[COOKIES.access];
  if (
    !bearer &&
    !['GET', 'HEAD', 'OPTIONS'].includes(request.method.toUpperCase()) &&
    !isTrustedOrigin(headers.origin, issuer)
  ) {
    throw new AuthError('invalid_token');
  }
  const principal = requirement.role
    ? await guard.verifyCurrent(token, 'api')
    : await guard.verify(token, 'api');
  if (requirement.scope) requireScope(principal, requirement.scope);
  if (requirement.role) requireRole(principal, requirement.role);
  return principal;
}

/** Explicit allowlist: new tools must declare their authentication policy here. */
const TOOL_SCOPES = {
  claim_username: 'recipes:create',
  use_template: 'recipes:install',
  get_template: 'recipes:install',
  check_for_updates: 'recipes:install',
  upload_template: 'recipes:create',
  update_template: 'recipes:create',
  submit_template: 'recipes:create',
  delete_template: 'recipes:create',
  build_template: 'recipes:read',
  fresh_build_check: 'recipes:create',
  submit_feedback: 'recipes:read',
  rate_template: 'recipes:rate',
  my_templates: 'recipes:read',
  my_installs: 'recipes:read',
  whoami: 'recipes:read',
} as const;

export async function authorizeMcpTool(guard: Guard, tool: string, authorization?: string) {
  if (['list_templates', 'get_skill', 'check_skill_updates', 'check_for_updates'].includes(tool))
    return undefined;
  if (!Object.hasOwn(TOOL_SCOPES, tool)) throw new AuthError('insufficient_scope');
  const principal = [
    'claim_username',
    'upload_template',
    'update_template',
    'submit_template',
    'delete_template',
    'fresh_build_check',
    'submit_feedback',
    'my_templates',
    'use_template',
    'get_template',
    'rate_template',
    'my_installs',
    'check_for_updates',
  ].includes(tool)
    ? await guard.verifyCurrent(bearerToken(authorization), 'mcp')
    : await guard.verify(bearerToken(authorization), 'mcp');
  requireScope(principal, TOOL_SCOPES[tool as keyof typeof TOOL_SCOPES]);
  // Ownership of update_template is checked against the template by M3/M5.
  return principal;
}
