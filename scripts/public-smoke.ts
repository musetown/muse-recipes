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

/** Read-only checks of the deployed anonymous boundary; no install receipts are created. */
async function verifyInstallBoundary(origin: string) {
  const request = (path: string, init?: RequestInit) =>
    fetch(`${origin}${path}`, {
      ...init,
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });
  const listing = await request('/api/templates?limit=1');
  const catalog = (await listing.json()) as { templates?: { slug: string; version: string }[] };
  const template = catalog.templates?.[0];
  if (!listing.ok || !template) throw new Error('Public discovery returned no template');
  const { slug, version } = template;
  const preview = await request(`/api/templates/${slug}/preview`);
  const metadata = (await preview.json()) as Record<string, unknown>;
  if (!preview.ok || 'master_prompt' in metadata || 'spec' in metadata)
    throw new Error('Public preview exposes template instructions or is unavailable');
  const page = await request(`/recipe/${slug}`);
  const html = await page.text();
  if (!page.ok || html.includes('numbered-spec') || /href="[^"\s]*\.mrec"/.test(html))
    throw new Error('Public recipe page exposes build content or a raw bundle link');
  for (const path of [
    `/api/templates/${slug}`,
    `/api/templates/${slug}/download`,
    `/assets/templates/${slug}/${version}/bundle.mrec`,
    '/delivery/not-a-ticket',
  ]) {
    const denied = await request(path);
    if (denied.status !== 401 || !denied.headers.get('www-authenticate'))
      throw new Error(`Anonymous content access must challenge: ${path}`);
  }
  for (const name of ['get_template', 'use_template']) {
    const denied = await request('/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': '2025-06-18',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'install-boundary',
        method: 'tools/call',
        params: { name, arguments: { slug } },
      }),
    });
    if (denied.status !== 401 || !denied.headers.get('www-authenticate'))
      throw new Error(`Anonymous MCP ${name} must challenge`);
  }
  console.log('PASS Public discovery and signed-in template/download boundary');
}
void main().catch(() => {
  console.error('Public smoke checks failed.');
  process.exitCode = 1;
});
