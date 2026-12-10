import {
  manifestExample,
  manifestSchema,
  readSkillRelease,
  skillChangelog,
  skillRegistry,
  skillHash,
} from '@muse-recipes/template-spec/skill-release';
import { CatalogError, compareVersions, object } from './catalog/service';

export function getSkill(input: unknown = {}) {
  const args = object(input);
  if (Object.keys(args).some((key) => !['version', 'since_version'].includes(key)))
    throw new CatalogError(400, 'invalid_arguments', 'Unknown skill argument.');
  for (const key of ['version', 'since_version'])
    if (
      args[key] !== undefined &&
      (typeof args[key] !== 'string' || !/^\d+\.\d+\.\d+$/.test(args[key]))
    )
      throw new CatalogError(400, 'invalid_arguments', 'Use a semantic skill version.');
  const release = readSkillRelease(args.version as string | undefined);
  if (!release) throw new CatalogError(404, 'skill_version_not_found', 'Skill version not found.');
  return {
    ...release,
    unchanged: args.since_version === release.version,
    changelog_since: skillRegistry()
      .releases.filter(
        (entry) =>
          compareVersions(entry.version, release.version) <= 0 &&
          (args.since_version === undefined ||
            compareVersions(entry.version, args.since_version as string) > 0),
      )
      .map(({ version, released_at, summary }) => ({ version, released_at, summary })),
  };
}
export function checkSkillUpdates(input: unknown) {
  const args = object(input);
  if (Object.keys(args).length !== 1 || typeof args.version !== 'string')
    throw new CatalogError(400, 'invalid_arguments', 'Supply the installed skill version.');
  const result = getSkill({ since_version: args.version });
  const release = Object.fromEntries(Object.entries(result).filter(([key]) => key !== 'content'));
  return {
    ...release,
    installed_version: args.version,
    update_available: compareVersions(result.version, args.version) > 0,
  };
}
/** Public HTTP and MCP share the same immutable release bytes and registry. */
export function skillHttp(
  path: string,
  method: string,
  ifNoneMatch?: string,
): { statusCode: number; headers: Record<string, string>; body: string } {
  if (!['GET', 'HEAD'].includes(method))
    return { statusCode: 405, headers: { allow: 'GET, HEAD' }, body: '' };
  const pinned = /^\/skill\/v\/(\d+\.\d+\.\d+)\/SKILL\.md$/.exec(path);
  if (
    !pinned &&
    ![
      '/skill',
      '/skill/',
      '/skill/SKILL.md',
      '/skill/version.json',
      '/skill/changelog',
      '/skill/manifest-schema.json',
      '/skill/manifest-example.json',
    ].includes(path)
  )
    throw new CatalogError(404, 'not_found', 'Skill endpoint not found.');
  if (path === '/skill/manifest-schema.json' || path === '/skill/manifest-example.json') {
    const payload = path.endsWith('schema.json') ? manifestSchema() : manifestExample();
    const etag = `"${skillHash(payload)}"`;
    const headers = {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=0, must-revalidate',
      'x-content-type-options': 'nosniff',
      etag,
    };
    if (ifNoneMatch === etag) return { statusCode: 304, headers, body: '' };
    return { statusCode: 200, headers, body: method === 'HEAD' ? '' : payload };
  }
  const release = getSkill(pinned ? { version: pinned[1] } : {});
  const { content } = release;
  const metadata = Object.fromEntries(
    Object.entries(release).filter(
      ([key]) => !['content', 'unchanged', 'changelog_since'].includes(key),
    ),
  );
  const json = path === '/skill/version.json';
  const changelog = path === '/skill/changelog';
  const payload = json ? JSON.stringify(metadata) : changelog ? skillChangelog() : content;
  const etag = `"${skillHash(payload)}"`;
  const headers = {
    'content-type': json ? 'application/json; charset=utf-8' : 'text/markdown; charset=utf-8',
    'cache-control': pinned
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=0, must-revalidate',
    'x-content-type-options': 'nosniff',
    etag,
  };
  if (ifNoneMatch === etag) return { statusCode: 304, headers, body: '' };
  return {
    statusCode: 200,
    headers,
    body: method === 'HEAD' ? '' : payload,
  };
}
