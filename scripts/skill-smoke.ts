import { createHash } from 'node:crypto';
import { readSkillRelease } from '../template-spec/cli/src/skill-release';

/** Read-only checks run from the deployment runner, including the real 401 path. */
export async function verifyPublicSkill(origin: string, request: typeof fetch = fetch) {
  const expected = readSkillRelease();
  if (!expected) throw new Error('No local skill release');
  const get = (path: string) =>
    request(`${origin}${path}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
  const metadataResponse = await get('/skill/version.json');
  const metadata = (await metadataResponse.json()) as { version: string; sha256: string };
  if (
    !metadataResponse.ok ||
    metadata.version !== expected.version ||
    metadata.sha256 !== expected.sha256
  )
    throw new Error('Hosted skill metadata differs from deployed release');
  const skillResponse = await get('/skill');
  const skill = await skillResponse.text();
  if (!skillResponse.ok || createHash('sha256').update(skill).digest('hex') !== expected.sha256)
    throw new Error('Hosted skill digest mismatch');
  const call = (name: string, args: Record<string, unknown> = {}) =>
    request(`${origin}/mcp`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': '2025-06-18',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'skill-smoke',
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    });
  const skillRpc = await call('get_skill');
  const payload = (await skillRpc.json()) as {
    result?: { isError?: boolean; structuredContent?: { content?: string; sha256?: string } };
  };
  if (
    !skillRpc.ok ||
    payload.result?.isError ||
    payload.result?.structuredContent?.content !== skill ||
    payload.result.structuredContent.sha256 !== expected.sha256
  )
    throw new Error('Public MCP skill differs from hosted release');
  const updatesRpc = await call('check_skill_updates', { version: expected.version });
  const updates = (await updatesRpc.json()) as {
    result?: { structuredContent?: { update_available?: boolean } };
  };
  if (!updatesRpc.ok || updates.result?.structuredContent?.update_available !== false)
    throw new Error('Public MCP skill update check failed');
  const who = await call('whoami');
  const whoBody = (await who.json()) as { error?: { message?: string } };
  if (
    who.status !== 401 ||
    whoBody.error?.message !== 'missing_token' ||
    !who.headers
      .get('www-authenticate')
      ?.includes(`${origin}/.well-known/oauth-protected-resource/mcp`)
  )
    throw new Error('MCP whoami must return 401 with standard OAuth discovery challenge');
}
