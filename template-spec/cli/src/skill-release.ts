/** Versioned skill distribution. Bundle provenance is independent of the latest skill. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const root = new URL(
  process.env.TEMPLATE_SPEC_ROOT
    ? `file://${process.env.TEMPLATE_SPEC_ROOT}/skill/`
    : '../../skill/',
  import.meta.url,
);
export interface SkillRelease {
  version: string;
  sha256: string;
  released_at: string;
  supports_formats: string[];
  summary: string;
}
export interface SkillRegistry {
  latest: string;
  releases: SkillRelease[];
}
export function skillRegistry(): SkillRegistry {
  return JSON.parse(readFileSync(new URL('versions.json', root), 'utf8')) as SkillRegistry;
}
export const skillHash = (content: string) => createHash('sha256').update(content).digest('hex');
export function compatibleSkill(release: SkillRelease, format: string): boolean {
  return release.supports_formats.some(
    (supported) =>
      supported.split('.').slice(0, 2).join('.') === format.split('.').slice(0, 2).join('.'),
  );
}
export function acceptedEmbeddedSkill(content: string, format: string): boolean {
  const hash = skillHash(content);
  return skillRegistry().releases.some(
    (release) => release.sha256 === hash && compatibleSkill(release, format),
  );
}
export function readSkillRelease(version?: string) {
  const registry = skillRegistry();
  const release = registry.releases.find((item) => item.version === (version ?? registry.latest));
  if (!release || !/^\d+\.\d+\.\d+$/.test(release.version)) return undefined;
  const content = readFileSync(new URL(`releases/${release.version}/SKILL.md`, root), 'utf8');
  if (skillHash(content) !== release.sha256) throw new Error('Skill release integrity failed.');
  return {
    ...release,
    name: 'ohhana-templates',
    url: `https://ohhana.ai/skill/v/${release.version}/SKILL.md`,
    changelog_url: 'https://ohhana.ai/skill/changelog',
    min_mcp: '2025-06-18',
    content,
  };
}
export function skillChangelog(): string {
  return readFileSync(new URL('CHANGELOG.md', root), 'utf8');
}
/** The closed manifest schema and a complete valid example, published beside the skill. */
export function manifestSchema(): string {
  return readFileSync(new URL('../schema/template-1.0.json', root), 'utf8');
}
export function manifestExample(): string {
  return readFileSync(new URL('manifest-example.json', root), 'utf8');
}
