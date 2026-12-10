/** Portable .oh transport. All content rules remain in validateBundle. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { completeBundle } from './build';
import { LIMITS, validateBundle, type Finding, type Report } from './validate';

export type Files = Record<string, Uint8Array>;
export function unpack(bytes: Uint8Array): Files {
  if (bytes.length > LIMITS.bundle) throw new Error('bundle: exceeds 25 MB');
  let size = 0;
  const names = new Set<string>();
  const files = unzipSync(bytes, {
    filter: (entry) => {
      const name = entry.name;
      if (name.endsWith('/')) return false;
      if (
        !/^[a-zA-Z0-9_./-]+$/.test(name) ||
        name.startsWith('/') ||
        name.split('/').some((part) => !part || part === '.' || part === '..') ||
        names.has(name)
      )
        throw new Error('bundle: unsafe or duplicate file path');
      names.add(name);
      size += entry.originalSize;
      if (size > LIMITS.bundle || names.size > 150)
        throw new Error('bundle: expanded size or file count exceeds limit');
      return true;
    },
  });
  return files;
}
export function pack(files: Files): Buffer {
  return Buffer.from(zipSync(files, { level: 6 }));
}
export function validateArchive(bytes: Uint8Array): { files: Files; report: Report } {
  const files = unpack(bytes);
  const dir = mkdtempSync(join(tmpdir(), 'oh-upload-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      const path = join(dir, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    }
    const report = validateBundle(dir);
    return { files, report: { ...report, dir: '.oh' } };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const extract = (files: Files, dir: string) => {
  for (const [name, content] of Object.entries(files)) {
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
};
/**
 * Upload-side build: generate the files a bundle lacks and record null asset hashes,
 * so a bundle of manifest.json and assets alone is complete. Returns the same bytes
 * when nothing was missing. Throws like unpack on an unsafe archive.
 */
export function completeArchive(bytes: Uint8Array): { bytes: Uint8Array; generated: string[] } {
  const files = unpack(bytes);
  const dir = mkdtempSync(join(tmpdir(), 'oh-complete-'));
  try {
    extract(files, dir);
    const generated = completeBundle(dir);
    if (generated.length === 0) return { bytes, generated };
    for (const name of generated) files[name] = readFileSync(join(dir, name));
    return { bytes: pack(files), generated };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
/**
 * Build from a manifest alone, with no files on disk and no CLI: the generated
 * prompt.txt and template.md, and every finding that does not depend on asset files.
 */
export function buildManifest(manifest: unknown): {
  status: Report['status'];
  findings: Finding[];
  asset_findings: Finding[];
  files: { 'prompt.txt': string; 'template.md': string } | null;
} {
  const text = JSON.stringify(manifest, null, 2) + '\n';
  if (Buffer.byteLength(text) > LIMITS.manifest) throw new Error('manifest: exceeds 500 KB');
  const dir = mkdtempSync(join(tmpdir(), 'oh-build-'));
  try {
    writeFileSync(join(dir, 'manifest.json'), text);
    // Generate from the manifest exactly as given: asset hashes the caller recorded are kept.
    const built = completeBundle(dir).includes('prompt.txt');
    const report = validateBundle(dir);
    // Asset files are not here: what only they can settle is reported apart, not as failure.
    const needsAssets = (f: Finding) =>
      f.blocker === 'screenshots' || ['INTEGRITY', 'L06', 'L13', 'ICON'].includes(f.rule);
    const findings = report.findings.filter((f) => !needsAssets(f));
    return {
      status: findings.some((f) => f.severity === 'error')
        ? 'fail'
        : findings.some((f) => f.severity === 'draft')
          ? 'draft'
          : 'pass',
      findings,
      asset_findings: report.findings.filter(needsAssets),
      files: built
        ? {
            'prompt.txt': readFileSync(join(dir, 'prompt.txt'), 'utf8'),
            'template.md': readFileSync(join(dir, 'template.md'), 'utf8'),
          }
        : null,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
