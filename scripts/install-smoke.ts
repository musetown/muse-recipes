/** Read-only checks of the deployed anonymous boundary; no install receipts are created. */
export async function verifyInstallBoundary(
  origin: string,
  fetcher: typeof fetch = fetch,
  log: (message: string) => void = console.log,
) {
  const request = (path: string, init?: RequestInit) =>
    fetcher(`${origin}${path}`, {
      ...init,
      headers: { Accept: 'application/json', ...init?.headers },
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });
  const listing = await request('/api/templates?limit=1');
  const catalog = (await listing.json()) as { templates?: { slug: string; version: string }[] };
  if (!listing.ok || !Array.isArray(catalog.templates))
    throw new Error(
      `Public discovery failed: GET /api/templates returned HTTP ${listing.status} or an invalid catalog`,
    );
  log('PASS Public discovery');
  const template = catalog.templates[0];
  // An empty listed catalog is valid (for example, all submissions may be unlisted).
  // Authentication must precede lookup, so a synthetic slug still exercises every gate.
  const { slug, version } = template ?? { slug: 'smoke-boundary-check', version: '0.0.0' };
  if (template) {
    const preview = await request(`/api/templates/${slug}/preview`);
    const metadata = (await preview.json()) as Record<string, unknown>;
    if (!preview.ok || 'master_prompt' in metadata || 'spec' in metadata)
      throw new Error(
        `Public preview failed: HTTP ${preview.status}, unavailable or exposes template instructions`,
      );
    if (typeof metadata.short_id !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(metadata.short_id))
      throw new Error('Template short ID is missing');
    const path = `/s/${metadata.short_id}`;
    const page = await request(path);
    const html = await page.text();
    if (!page.ok || html.includes('numbered-spec') || /href="[^"\s]*\.mrec"/.test(html))
      throw new Error(
        `Public recipe page failed: HTTP ${page.status}, unavailable or exposes build content/raw bundle`,
      );
    if (!html.includes(`rel="canonical" href="${origin}${path}"`))
      throw new Error('Template canonical URL differs');
    const old = await request(`/recipe/${slug}`);
    if (old.status !== 404 || old.headers.has('location'))
      throw new Error('Old template URL must return 404 without a redirect');
    log('PASS Public template preview and recipe page');
  } else {
    log('SKIP Public template preview and recipe page: no listed templates');
  }
  for (const path of [
    `/api/templates/${slug}`,
    `/api/templates/${slug}/download`,
    `/assets/templates/${slug}/${version}/bundle.mrec`,
    '/delivery/not-a-ticket',
  ]) {
    const denied = await request(path);
    if (denied.status !== 401 || !denied.headers.get('www-authenticate'))
      throw new Error(`Anonymous content access must challenge: ${path} (HTTP ${denied.status})`);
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
      throw new Error(`Anonymous MCP ${name} must challenge (HTTP ${denied.status})`);
  }
  log('PASS Anonymous template/download/MCP access challenges');
}
