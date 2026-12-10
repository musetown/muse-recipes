import { appendFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
async function main() {
  if (
    process.env.GITHUB_EVENT_NAME !== 'push' ||
    process.env.GITHUB_REF !== 'refs/heads/main' ||
    process.env.GITHUB_REPOSITORY !== 'musetown/muse-recipes'
  )
    throw new Error('Deployment is main push only');
  const {
    ACTIONS_ID_TOKEN_REQUEST_URL: url,
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: token,
    DEPLOY_ROLE: role,
    GITHUB_ENV: env,
  } = process.env;
  if (!url || !token || !role || !env) throw new Error('Missing GitHub OIDC environment');
  const endpoint = new URL(url);
  if (endpoint.protocol !== 'https:') throw new Error('Invalid OIDC endpoint');
  endpoint.searchParams.set('audience', 'sts.amazonaws.com');
  const response = await fetch(endpoint, {
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('GitHub OIDC request failed');
  const body = (await response.json()) as { value?: string };
  if (!body.value || !/^[\w.-]+$/.test(body.value)) throw new Error('Invalid GitHub token');
  console.log(`::add-mask::${body.value}`);
  const dir = mkdtempSync(join(tmpdir(), 'muse-oidc-'));
  try {
    const path = join(dir, 'token');
    writeFileSync(path, body.value, { mode: 0o600 });
    const result = JSON.parse(
      execFileSync(
        'aws',
        [
          'sts',
          'assume-role-with-web-identity',
          '--role-arn',
          role,
          '--role-session-name',
          `muse-${process.env.GITHUB_RUN_ID ?? 'deploy'}`,
          '--web-identity-token',
          `file://${path}`,
          '--duration-seconds',
          '3600',
          '--output',
          'json',
        ],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      ),
    ) as { Credentials: { AccessKeyId: string; SecretAccessKey: string; SessionToken: string } };
    const entries = {
      AWS_ACCESS_KEY_ID: result.Credentials.AccessKeyId,
      AWS_SECRET_ACCESS_KEY: result.Credentials.SecretAccessKey,
      AWS_SESSION_TOKEN: result.Credentials.SessionToken,
    };
    for (const [name, value] of Object.entries(entries)) {
      if (!value || /[\r\n]/.test(value)) throw new Error('Invalid STS credential');
      console.log(`::add-mask::${value}`);
      appendFileSync(env, `${name}=${value}\n`);
    }
  } catch {
    throw new Error('OIDC role assumption failed');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
void main().catch(() => {
  console.error('Deployment credentials unavailable.');
  process.exitCode = 1;
});
