// Read-only post-cutover checks. Does not log in or mutate production data.
import assert from 'node:assert/strict';

async function main() {
  const origin = 'https://ohhana.ai';
  const paths = [
    '/start?q=meal%20plan&tag=a&tag=b&flag=',
    '/api/templates',
    '/mcp',
    '/.well-known/oauth-authorization-server',
  ];
  for (const host of ['www.ohhana.ai', 'muse-recipes.com', 'www.muse-recipes.com']) {
    for (const path of paths) {
      const response = await fetch(`https://${host}${path}`, {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(15000),
      });
      assert.equal(response.status, 301, `${host}${path}: expected 301`);
      const expected = new URL(`${origin}${path}`);
      const actual = new URL(response.headers.get('location') ?? '');
      // CloudFront groups query parameters; key order is not guaranteed.
      // Sorting keeps repeated values in order and still checks every value.
      expected.searchParams.sort();
      actual.searchParams.sort();
      assert.equal(actual.href, expected.href);
      console.log(`PASS redirect ${host}${path}`);
    }
    // MCP and OAuth clients POST: the redirect must keep the method (308).
    // The edge answers before any origin, so nothing is written.
    const post = await fetch(`https://${host}/mcp`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(15000),
    });
    assert.equal(post.status, 308, `${host}/mcp POST: expected 308`);
    assert.equal(post.headers.get('location'), `${origin}/mcp`);
    console.log(`PASS redirect ${host}/mcp POST 308`);
  }
  for (const path of ['/start', '/connect.html', '/admin', '/privacy', '/terms', '/submissions']) {
    const response = await fetch(`${origin}${path}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.ok(html.includes(`rel="canonical" href="${origin}${path}"`));
    assert.ok(!html.includes('https://muse-recipes.com'));
    if (path === '/start') {
      assert.ok(html.includes(`${origin}/mcp`));
      assert.ok(!html.includes('mailto:takedown@'));
    }
    console.log(`PASS canonical ${path}`);
  }
  for (const path of ['/report', '/report/', '/report/index.html']) {
    const response = await fetch(`${origin}${path}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.ok(html.includes('data-copy="report-prompt"'));
    assert.ok(!/<form|<textarea|<input/.test(html));
    console.log(`PASS Muse report page ${path} 200`);
  }
  for (const [path, field, expected] of [
    ['/.well-known/oauth-authorization-server', 'issuer', origin],
    ['/.well-known/oauth-protected-resource/mcp', 'resource', `${origin}/mcp`],
    ['/.well-known/oauth-protected-resource/api', 'resource', `${origin}/api`],
  ] as const) {
    const response = await fetch(`${origin}${path}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    assert.equal(response.status, 200);
    const metadata = (await response.json()) as Record<string, unknown>;
    assert.equal(metadata[field], expected);
    assert.ok(!JSON.stringify(metadata).includes('https://muse-recipes.com'));
    console.log(`PASS discovery ${path}`);
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Domain smoke checks failed.');
  process.exitCode = 1;
});
