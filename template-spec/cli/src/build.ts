/**
 * `muse-recipe build` (DESIGN.md §1.2): the only way recipe.md, prompt.txt and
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
  for (const image of [manifest.assets.cover, ...manifest.assets.screenshots]) {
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
  writeIfChanged(dir, 'recipe.md', renderRecipe(manifest, prompt), written);
  writeIfChanged(dir, 'skill.md', readFileSync(SKILL_PATH, 'utf8'), written);
  return { written, errors: [] };
}
