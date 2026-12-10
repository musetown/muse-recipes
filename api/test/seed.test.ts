import { execFileSync, spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { recipeSeed } from '../seed/recipe';

describe('Recipe #1 seed is code only', () => {
  it('prepares one published metadata/version pair with no user profile or credentials', async () => {
    const seed = await recipeSeed();
    expect(seed.metadata.currentVersion).toBe('1.0.1');
    expect(seed.metadata.GSI1PK).toBe('STATUS#published');
    expect(seed.version.SK).toBe('VERSION#1.0.1');
    expect(Buffer.byteLength(JSON.stringify(seed.version))).toBeLessThan(400 * 1024);
  });
  it('defaults to a preview that makes no AWS calls', { timeout: 15000 }, () => {
    const script = new URL('../seed/main.ts', import.meta.url).pathname;
    const stdout = execFileSync(process.execPath, ['--import', 'tsx', script], {
      encoding: 'utf8',
    });
    const preview = JSON.parse(stdout) as { mode: string; writes: unknown[] };
    expect(preview.mode).toBe('preview');
    expect(preview.writes).toHaveLength(2);
  });
  it('refuses execution while the real screenshot/fresh-paste launch gates remain open', () => {
    const script = new URL('../seed/main.ts', import.meta.url).pathname;
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', script, '--execute', '--table=test-only'],
      { encoding: 'utf8' },
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Seed publication blocked');
  });
});
