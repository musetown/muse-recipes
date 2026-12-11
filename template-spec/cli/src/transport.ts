/** Bounded ZIP decoding without schema, skill filesystem or native dependencies. */
import { unzipSync } from 'fflate';
export const MAX_BUNDLE_BYTES = 25 * 1024 * 1024;
export type Files = Record<string, Uint8Array>;
export function unpack(bytes: Uint8Array): Files {
  if (bytes.length > MAX_BUNDLE_BYTES) throw new Error('bundle: exceeds 25 MB');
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
      if (size > MAX_BUNDLE_BYTES || names.size > 150)
        throw new Error('bundle: expanded size or file count exceeds limit');
      return true;
    },
  });
  return files;
}
