/** Portable .mrec transport. All content rules remain in validateBundle. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { LIMITS, validateBundle, type Report } from './validate';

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
  const dir = mkdtempSync(join(tmpdir(), 'mrec-upload-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      const path = join(dir, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    }
    const report = validateBundle(dir);
    return { files, report: { ...report, dir: '.mrec' } };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
