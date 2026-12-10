import { verifyInstallBoundary } from './install-smoke';
import { verifyPublicSkill } from './skill-smoke';
import { checkServices } from '../web/src/health';
async function main() {
  const origin = process.env.SMOKE_ORIGIN ?? 'https://ohhana.ai';
  if (new URL(origin).origin !== origin || !origin.startsWith('https://'))
    throw new Error('SMOKE_ORIGIN must be an HTTPS origin');
  for (const path of ['/', '/start']) {
    const head = await fetch(`${origin}${path}`, {
      method: 'HEAD',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (head.status !== 200 || !(head.headers.get('content-type') ?? '').includes('text/html'))
      throw new Error(`Page HEAD smoke failed: ${path}`);
    console.log(`PASS HEAD ${path}`);
    const response = await fetch(`${origin}${path}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (
      !response.ok ||
      !(response.headers.get('content-type') ?? '').includes('text/html') ||
      !(await response.text()).includes('Ohhana')
    )
      throw new Error(`Page smoke failed: ${path}`);
    console.log(`PASS GET ${path}`);
  }
  const checks = await checkServices(origin);
  for (const check of checks)
    console.log(`${check.state === 'available' ? 'PASS' : 'FAIL'} ${check.name}`);
  await verifyPublicSkill(origin);
  console.log('PASS Hosted skill, public MCP skill tools and whoami OAuth challenge');
  await verifyInstallBoundary(origin);
  if (checks.some((check) => check.state !== 'available')) process.exitCode = 1;
}

void main().catch((error: unknown) => {
  console.error(
    `Public smoke checks failed: ${error instanceof Error ? error.message : 'unknown failure'}`,
  );
  process.exitCode = 1;
});
