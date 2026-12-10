/**
 * `ohhana build` (DESIGN.md §1.2): the only way template.md, prompt.txt and
 * skill.md come to exist. It reads manifest.json, records what the asset files
 * really are (SHA-256, pixel size), and regenerates the three files.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderPrompt, renderRecipe } from './generate';
import { readImage } from './images';
import type { Manifest } from './types';
import { SKILL_PATH, sha256, validateBundle, type Finding } from './validate';

export interface BuildResult {
  /** Files written because their content changed. */
  written: string[];
  /** Schema errors that stopped the build. Empty when it ran. */
  errors: Finding[];
}

/** Sets sha256 and pixel size from the files on disk; null where a file is absent. */
function recordAssets(dir: string, manifest: Manifest) {
  const hash = (path: string) => {
    const full = join(dir, path);
    return existsSync(full) ? readFileSync(full) : undefined;
  };
  for (const image of [
    manifest.assets.cover,
    ...(manifest.assets.icon ? [manifest.assets.icon] : []),
    ...manifest.assets.screenshots,
  ]) {
    const bytes = hash(image.path);
    const info = bytes === undefined ? undefined : readImage(bytes);
    image.sha256 = bytes === undefined ? null : sha256(bytes);
    image.width = info?.width ?? null;
    image.height = info?.height ?? null;
  }
  for (const demo of manifest.assets.demos ?? []) {
    const bytes = hash(demo.path);
    demo.sha256 = bytes === undefined ? null : sha256(bytes);
  }
}

function writeIfChanged(dir: string, name: string, content: string, written: string[]) {
  const full = join(dir, name);
  if (existsSync(full) && readFileSync(full, 'utf8') === content) return;
  writeFileSync(full, content);
  written.push(name);
}

export function buildBundle(dir: string): BuildResult {
  // Reuse the validator's schema check: a manifest that fails it cannot be rendered.
  const schemaErrors = validateBundle(dir).findings.filter((f) => f.rule === 'SCHEMA');
  if (schemaErrors.length > 0) return { written: [], errors: schemaErrors };

  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Manifest;
  const written: string[] = [];
  recordAssets(dir, manifest);
  writeIfChanged(dir, 'manifest.json', JSON.stringify(manifest, null, 2) + '\n', written);
  const prompt = renderPrompt(manifest);
  writeIfChanged(dir, 'prompt.txt', prompt, written);
  writeIfChanged(dir, 'template.md', renderRecipe(manifest, prompt), written);
  writeIfChanged(dir, 'skill.md', readFileSync(SKILL_PATH, 'utf8'), written);
  return { written, errors: [] };
}

/**
 * Fills in only what a bundle lacks: missing generated files, and asset hashes and
 * sizes still null. Files that are present are left alone for the validator to judge.
 * Used at upload, so a creator without the CLI can send manifest.json and assets only.
 */
export function completeBundle(dir: string): string[] {
  const manifestPath = join(dir, 'manifest.json');
  if (!existsSync(manifestPath)) return [];
  if (validateBundle(dir).findings.some((f) => f.rule === 'SCHEMA')) return [];
  const original = readFileSync(manifestPath, 'utf8');
  const manifest = JSON.parse(original) as Manifest;
  const recorded = JSON.parse(original) as Manifest;
  recordAssets(dir, recorded);
  let changed = false;
  const all = (m: Manifest) => [
    m.assets.cover,
    ...(m.assets.icon ? [m.assets.icon] : []),
    ...m.assets.screenshots,
  ];
  const images = all(manifest);
  const measured = all(recorded);
  for (const [i, image] of images.entries()) {
    for (const key of ['sha256', 'width', 'height'] as const) {
      if (image[key] === null && measured[i]![key] !== null) {
        (image as unknown as Record<string, unknown>)[key] = measured[i]![key];
        changed = true;
      }
    }
  }
  for (const [i, demo] of (manifest.assets.demos ?? []).entries()) {
    const sha = recorded.assets.demos![i]!.sha256;
    if (demo.sha256 === null && sha !== null) {
      demo.sha256 = sha;
      changed = true;
    }
  }
  const written: string[] = [];
  if (changed) {
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    written.push('manifest.json');
  }
  const prompt = renderPrompt(manifest);
  const generated: [string, () => string][] = [
    ['prompt.txt', () => prompt],
    ['template.md', () => renderRecipe(manifest, prompt)],
    ['skill.md', () => readFileSync(SKILL_PATH, 'utf8')],
  ];
  for (const [name, content] of generated) {
    if (existsSync(join(dir, name))) continue;
    writeFileSync(join(dir, name), content());
    written.push(name);
  }
  return written;
}
