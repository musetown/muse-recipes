import { authorizeApi, type ApiAuthRequest } from '@muse-recipes/auth/middleware';
import { runtimeGuard } from '@muse-recipes/auth/runtime';
import { ENV, type Role, type Scope } from '@muse-recipes/auth/config';

/** Call before a protected API handler; role gates consult current table state. */
export function authenticate(
  request: ApiAuthRequest,
  requirement: { scope?: Scope; role?: Role } = {},
) {
  return authorizeApi(runtimeGuard(), process.env[ENV.issuer] ?? '', request, requirement);
}
