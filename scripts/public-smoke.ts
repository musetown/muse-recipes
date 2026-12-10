import { checkServices } from '../web/src/health';
async function main() {
  const origin = process.env.SMOKE_ORIGIN ?? 'https://muse-recipes.com';
  if (new URL(origin).origin !== origin || !origin.startsWith('https://'))
    throw new Error('SMOKE_ORIGIN must be an HTTPS origin');
  for (const path of ['/', '/start']) {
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
  if (checks.some((check) => check.state !== 'available')) process.exitCode = 1;
}
void main().catch(() => {
  console.error('Public smoke checks failed.');
  process.exitCode = 1;
});
