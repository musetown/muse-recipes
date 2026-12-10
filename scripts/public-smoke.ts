import { verifyInstallBoundary } from './install-smoke';
import { verifyPublicSkill } from './skill-smoke';
import { checkServices } from '../web/src/health';
/**
 * The admin console answers on its own host, and gives a visitor who is not a
 * signed-in admin nothing but the sign-in shell. No account is used or written.
 */
async function verifyAdminConsole(origin: string) {
  const admin = origin.replace('://', '://admin.');
  const get = (path: string) =>
    fetch(`${admin}${path}`, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
  const page = await get('/');
  const html = await page.text();
  if (
    page.status !== 200 ||
    !(page.headers.get('content-type') ?? '').includes('text/html') ||
    !html.includes('<title>Ohhana Admin</title>') ||
    !(page.headers.get('x-robots-tag') ?? '').includes('noindex')
  )
    throw new Error('Admin console page smoke failed');
  console.log('PASS GET admin console');
  for (const path of [
    '/api/admin/overview',
    '/api/admin/users',
    '/api/admin/submissions',
    '/api/admin/review',
  ]) {
    const response = await get(path);
    if (response.status !== 401) throw new Error(`Admin API is not refusing visitors: ${path}`);
  }
  console.log('PASS admin API refuses a visitor who is not signed in');
  const session = await get('/api/auth/session');
  if (session.status !== 401) throw new Error('Admin session smoke failed');
  // Nothing else of the API exists on the admin host.
  for (const path of ['/api/templates', '/api/account', '/mcp'])
    if ((await get(path)).status !== 404) throw new Error(`Admin host exposes ${path}`);
  const login = await get('/api/auth/admin/login');
  if (
    login.status !== 302 ||
    !(login.headers.get('location') ?? '').startsWith(`${origin}/api/auth/admin/grant?state=`)
  )
    throw new Error('Admin sign-in smoke failed');
  console.log('PASS admin sign-in starts at the site, and the admin host serves nothing else');
}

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
  await verifyAdminConsole(origin);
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
