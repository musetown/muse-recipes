import { authorizeMcpTool } from '@muse-recipes/auth/middleware';
import { runtimeGuard } from '@muse-recipes/auth/runtime';

/** Call before dispatching tools/call; only the two public read tools bypass auth. */
export function authenticateTool(tool: string, authorization?: string) {
  if (tool === 'list_templates' || tool === 'get_template') return Promise.resolve(undefined);
  return authorizeMcpTool(runtimeGuard(), tool, authorization);
}
