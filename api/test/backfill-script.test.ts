import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

describe('backfill deployment entry point', () => {
  it('runs with the workflow command in the CommonJS scripts package and reports configuration errors', () => {
    const root = new URL('../../', import.meta.url);
    const env = { ...process.env };
    delete env.TABLE_NAME;
    // Execute the same command as deploy.yml. Importing under Vitest alone
    // would hide tsx's CommonJS transform failure on top-level await.
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/backfill-short-ids.ts'],
      { cwd: root, env, encoding: 'utf8', timeout: 10_000 },
    );
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr.trim()).toBe('TABLE_NAME required');
  });
});
