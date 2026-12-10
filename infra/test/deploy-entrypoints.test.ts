import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

describe('GitHub deployment entrypoints', () => {
  it('loads the domain smoke command without network access or a module-format error', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ohhana-domain-smoke-test-'));
    try {
      const preload = join(dir, 'mock.mjs');
      writeFileSync(
        preload,
        "globalThis.fetch = async () => { throw new Error('mock-network-blocked'); };\n",
      );
      const result = spawnSync(
        process.execPath,
        ['--import', 'tsx', '--import', preload, '../scripts/domain-smoke.ts'],
        {
          encoding: 'utf8',
          timeout: 30000,
        },
      );
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('mock-network-blocked');
      expect(result.stderr).not.toMatch(/TransformError|top-level await|Top-level await/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 35000);
  it('runs the exact credential command with mocked OIDC/STS and preserves the main-only gate', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ohhana-deploy-test-'));
    try {
      const preload = join(dir, 'mock.mjs');
      const environment = join(dir, 'github-env');
      writeFileSync(environment, '');
      writeFileSync(
        preload,
        `
        import assert from 'node:assert/strict';
        import childProcess from 'node:child_process';
        import { readFileSync } from 'node:fs';
        import { syncBuiltinESMExports } from 'node:module';
        globalThis.fetch = async (url, options) => {
          assert.equal(url.searchParams.get('audience'), 'sts.amazonaws.com');
          assert.equal(options.headers.Authorization, 'Bearer test-request-token');
          return new Response(JSON.stringify({ value: 'test.oidc.token' }));
        };
        childProcess.execFileSync = (command, args) => {
          assert.equal(command, 'aws');
          assert.deepEqual(args.slice(0, 2), ['sts', 'assume-role-with-web-identity']);
          const tokenFile = args[args.indexOf('--web-identity-token') + 1].slice(7);
          assert.equal(readFileSync(tokenFile, 'utf8'), 'test.oidc.token');
          return JSON.stringify({ Credentials: { AccessKeyId: 'test-access', SecretAccessKey: 'test-secret', SessionToken: 'test-session' } });
        };
        syncBuiltinESMExports();
      `,
      );
      const args = ['--import', 'tsx', '--import', preload, '../scripts/github-credentials.ts'];
      const env = {
        ...process.env,
        GITHUB_EVENT_NAME: 'push',
        GITHUB_REF: 'refs/heads/main',
        GITHUB_REPOSITORY: 'musetown/muse-recipes',
        GITHUB_ENV: environment,
        ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.example.test/token',
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'test-request-token',
        DEPLOY_ROLE: 'test-role',
      };
      const success = spawnSync(process.execPath, args, { env, encoding: 'utf8', timeout: 30000 });
      expect(success.status, success.stderr).toBe(0);
      expect(readFileSync(environment, 'utf8')).toBe(
        'AWS_ACCESS_KEY_ID=test-access\nAWS_SECRET_ACCESS_KEY=test-secret\nAWS_SESSION_TOKEN=test-session\n',
      );
      writeFileSync(environment, '');
      const denied = spawnSync(process.execPath, args, {
        env: { ...env, GITHUB_REF: 'refs/heads/feature' },
        encoding: 'utf8',
        timeout: 30000,
      });
      expect(denied.status).toBe(1);
      expect(denied.stderr).toContain('Deployment credentials unavailable.');
      expect(readFileSync(environment, 'utf8')).toBe('');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 70000);
  it('loads the public smoke command without a CommonJS top-level-await error', () => {
    const result = spawnSync(process.execPath, ['--import', 'tsx', '../scripts/public-smoke.ts'], {
      env: { ...process.env, SMOKE_ORIGIN: 'http://invalid.example.test' },
      encoding: 'utf8',
      timeout: 30000,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      'Public smoke checks failed: SMOKE_ORIGIN must be an HTTPS origin',
    );
    expect(result.stderr).not.toMatch(/TransformError|top-level await|Top-level await/);
  }, 35000);
});
