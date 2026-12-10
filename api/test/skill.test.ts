import { readFileSync } from 'node:fs';
import type { APIGatewayProxyEventV2, Context } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import {
  acceptedEmbeddedSkill,
  readSkillRelease,
  skillHash,
  skillRegistry,
} from '@muse-recipes/template-spec/skill-release';
import { getSkill, checkSkillUpdates, skillHttp } from '../src/skill';
import { buildManifest } from '@muse-recipes/template-spec/archive';
import { createApiHandler } from '../src/handlers/templates';
import { fixture } from './support/catalog';

describe('published manifest schema and example', () => {
  it('serves the closed schema and a complete example that passes it', () => {
    const schema = skillHttp('/skill/manifest-schema.json', 'GET');
    expect(schema.statusCode).toBe(200);
    expect(schema.headers['content-type']).toContain('application/json');
    expect(schema.body).toBe(
      readFileSync(
        new URL('../../template-spec/schema/template-1.0.json', import.meta.url),
        'utf8',
      ),
    );
    const example = skillHttp('/skill/manifest-example.json', 'GET');
    expect(skillHttp('/skill/manifest-example.json', 'GET', example.headers.etag).statusCode).toBe(
      304,
    );
    const built = buildManifest(JSON.parse(example.body));
    expect(built.findings.map((f) => f.rule)).toEqual(['L12']);
    expect(built.status).toBe('draft');
    expect(built.files?.['prompt.txt']).toContain('Pocket Budget');
  });
});

describe('versioned Ohhana skill distribution', () => {
  it('serves exact released bytes with checksum, immutable versions and conditional reads', () => {
    const latest = getSkill();
    expect(latest.content).toBe(
      readFileSync(new URL('../../template-spec/skill/skill.md', import.meta.url), 'utf8'),
    );
    expect(skillHash(latest.content)).toBe(latest.sha256);
    const response = skillHttp('/skill', 'GET');
    expect(response.body).toBe(latest.content);
    expect(response.headers.etag).toBe(`"${latest.sha256}"`);
    expect(response.headers['content-type']).toBe('text/markdown; charset=utf-8');
    expect(skillHttp('/skill', 'GET', response.headers.etag).statusCode).toBe(304);
    expect(skillHttp('/skill', 'HEAD').body).toBe('');
    const pinned = skillHttp(`/skill/v/${latest.version}/SKILL.md`, 'GET');
    expect(pinned.body).toBe(latest.content);
    expect(pinned.headers['cache-control']).toContain('immutable');
    const metadata: unknown = JSON.parse(skillHttp('/skill/version.json', 'GET').body);
    expect(metadata).toMatchObject({
      version: latest.version,
      sha256: latest.sha256,
      name: latest.name,
    });
    expect(metadata).not.toHaveProperty('content');
    expect(skillHttp('/skill/changelog', 'GET').body).toContain(latest.version);
  });

  it('reports only newer releases, supports pin/rollback fetches and preserves approved bundle provenance', () => {
    const registry = skillRegistry();
    expect(checkSkillUpdates({ version: registry.latest }).update_available).toBe(false);
    expect(checkSkillUpdates({ version: '99.0.0' }).update_available).toBe(false);
    expect(checkSkillUpdates({ version: '1.0.0' }).update_available).toBe(true);
    expect(getSkill({ since_version: registry.latest }).changelog_since).toEqual([]);
    for (const release of registry.releases) {
      const pinned = readSkillRelease(release.version)!;
      expect(acceptedEmbeddedSkill(pinned.content, '1.0.0')).toBe(true);
      expect(acceptedEmbeddedSkill(pinned.content + '\nUnreviewed instructions', '1.0.0')).toBe(
        false,
      );
      expect(acceptedEmbeddedSkill(pinned.content, '2.0.0')).toBe(false);
    }
  });

  it('rejects unknown versions, path traversal, unknown arguments and mutations', () => {
    expect(() => getSkill({ version: '../../secret' })).toThrow();
    expect(() => getSkill({ version: '999.0.0' })).toThrow('Skill version not found');
    expect(() => getSkill({ secret: 'data' })).toThrow();
    expect(() => checkSkillUpdates({})).toThrow();
    expect(() => skillHttp('/skill/private', 'GET')).toThrow();
    expect(skillHttp('/skill', 'POST').statusCode).toBe(405);
  });

  it('routes skill HTTP without account, secret lookup or catalog access', async () => {
    const f = await fixture();
    const handler = createApiHandler({
      catalog: f.catalog,
      issuer: 'https://ohhana.ai',
      guard: () => {
        throw new Error('No authentication for public skill');
      },
      log: () => {},
    });
    const event = {
      rawPath: '/skill',
      headers: {},
      requestContext: { http: { method: 'GET' } },
    } as APIGatewayProxyEventV2;
    const response = await handler(event, { awsRequestId: 'skill-test' } as Context);
    expect(response.statusCode).toBe(200);
    expect(response.body).toBe(getSkill().content);
    expect(f.send).not.toHaveBeenCalled();
  });
});
