import { describe, expect, it } from 'vitest';
import { verifyPublicSkill } from '../../scripts/skill-smoke';
import { readSkillRelease } from '../../template-spec/cli/src/skill-release';

const origin = 'https://ohhana.ai';
function mockRequest(failure?: 'challenge' | 'digest' | 'rpc'): typeof fetch {
  const release = readSkillRelease()!;
  return (url, init) => {
    expect(new Headers(init?.headers).has('authorization')).toBe(false);
    const path = new URL(url instanceof Request ? url.url : url).pathname;
    if (path === '/skill/version.json') return Promise.resolve(Response.json(release));
    if (path === '/skill')
      return Promise.resolve(new Response(failure === 'digest' ? 'wrong' : release.content));
    if (typeof init?.body !== 'string') throw new Error('Expected a JSON request body');
    const call = JSON.parse(init.body) as { params: { name: string } };
    if (call.params.name === 'whoami')
      return Promise.resolve(
        new Response(JSON.stringify({ error: { message: 'missing_token' } }), {
          status: 401,
          headers:
            failure === 'challenge'
              ? {}
              : {
                  'WWW-Authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
                },
        }),
      );
    if (call.params.name === 'get_skill')
      return Promise.resolve(
        Response.json({
          result: {
            structuredContent: {
              ...release,
              content: failure === 'rpc' ? 'wrong' : release.content,
            },
          },
        }),
      );
    return Promise.resolve(
      Response.json({ result: { structuredContent: { update_available: false } } }),
    );
  };
}
describe('public skill deployment smoke', () => {
  it('verifies release integrity and the real unauthenticated challenge without credentials', async () => {
    await expect(verifyPublicSkill(origin, mockRequest())).resolves.toBeUndefined();
  });
  it.each(['challenge', 'digest', 'rpc'] as const)(
    'fails deployment smoke on a broken %s response',
    async (failure) => {
      await expect(verifyPublicSkill(origin, mockRequest(failure))).rejects.toThrow();
    },
  );
});
