import { spawnSync } from 'node:child_process';
import { describe, it, expect } from 'vitest';
describe('image backfill entry point', () => {
  it('makes no AWS calls without explicit configuration and requires separate production approval', () => {
    const run = (args: string[]) =>
      spawnSync(process.execPath, ['--import', 'tsx', 'scripts/backfill-images.ts', ...args], {
        cwd: new URL('../../', import.meta.url),
        encoding: 'utf8',
        timeout: 10000,
      });
    const help = run([]);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('No AWS calls.');
    const rejected = run([
      '--table',
      'muse-recipes-prod',
      '--bucket',
      'muse-recipes-assets-prod',
      '--function',
      'muse-recipes-prod-thumbnails',
      '--execute',
    ]);
    expect(rejected.status).toBe(1);
    expect(rejected.stderr).toContain('Production backfill needs conductor/Yash approval');
  });
});
