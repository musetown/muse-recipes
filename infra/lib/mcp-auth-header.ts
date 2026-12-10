/**
 * Source of the CloudFront Function that restores `WWW-Authenticate` on `/mcp`
 * responses.
 *
 * Lambda Function URLs rename a `WWW-Authenticate` header set by the function
 * to `x-amzn-Remapped-WWW-Authenticate`. MCP clients find the OAuth protected
 * resource metadata from that header on a 401 (MCP 2025-06-18, RFC 9728 §5.1),
 * so without it, sign-in discovery depends on the client falling back to the
 * well-known URL. This copies the remapped value back under its real name, on
 * the viewer response, and removes the remapped copy. Nothing else changes.
 *
 * Plain ES5 in a string, like `www-redirect.ts`; `test/mcp-auth-header.test.ts`
 * runs the exact string that ships.
 */
export function mcpAuthHeaderFunctionCode(): string {
  return `function handler(event) {
  var response = event.response;
  var headers = response.headers;
  var remapped = headers['x-amzn-remapped-www-authenticate'];
  if (remapped && !headers['www-authenticate']) {
    headers['www-authenticate'] = { value: remapped.value };
  }
  if (remapped) delete headers['x-amzn-remapped-www-authenticate'];
  return response;
}`;
}
