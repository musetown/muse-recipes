import { createDeliveryHandler } from '../src/handlers/delivery';
import { createHash, randomUUID } from 'node:crypto';
import type { APIGatewayProxyEventV2, Context } from 'aws-lambda';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { cleanup } from '../../template-spec/cli/test/fixture';
import { bundle, checks, issuer, world } from './support/products';
import { createApiHandler } from '../src/handlers/templates';
import { createMcpHandler, PROTOCOL } from '../../mcp/src/handler';
import { Delivery, deliveryPrincipal } from '../src/product/delivery';
import { Engagement } from '../src/product/engagement';
import { harvest, throttle } from '../src/catalog/rate-limit';
import { discoveryView } from '../src/catalog/preview';

afterAll(cleanup);
const slug = 'pocket-budget';
async function setup() {
  const w = await world();
  const profile = w.get('USER#other', 'PROFILE')!;
  delete profile.username;
  w.put(profile);
  await w.products.upload(w.principal('creator'), { bundle_base64: bundle().toString('base64') });
  await w.products.submit(w.principal('creator'), { template_id: slug, version: '1.1.0' });
  await w.products.review(w.principal('reviewer'), {
    template_id: slug,
    version: '1.1.0',
    decision: 'approve',
    checklist: checks,
  });
  w.put({
    ...w.get(`TEMPLATE#${slug}`, 'METADATA')!,
    listing: 'pending',
    GSI1PK: 'STATUS#unlisted',
  });
  let now = 1900000000;
  const delivery = new Delivery(
    w.catalog,
    w.products,
    () => Promise.resolve('delivery-test-key-with-32-bytes-minimum'),
    issuer,
    () => now,
  );
  const deps = { ...w, delivery, issuer, log: vi.fn(), pageAssets: () => Promise.resolve('') };
  return {
    ...w,
    delivery,
    deps,
    expire: () => {
      now += 120;
    },
    engagement: new Engagement(w.products, w.catalog),
  };
}
const context = { awsRequestId: 'install-test' } as Context;
const event = (path: string, token?: string, body?: unknown): APIGatewayProxyEventV2 =>
  ({
    rawPath: path,
    rawQueryString: '',
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}) },
    requestContext: { http: { sourceIp: '192.0.2.77', method: body ? 'POST' : 'GET' } },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }) as APIGatewayProxyEventV2;

describe('signed-in install boundary', () => {
  it('keeps unlisted discovery public while blocking all anonymous content/install paths', async () => {
    const w = await setup(),
      api = createApiHandler(w.deps);
    for (const path of [
      `/api/templates/${slug}`,
      `/api/templates/${slug}/download`,
      '/api/public/use',
    ]) {
      const result = await api(
        event(
          path,
          undefined,
          path.endsWith('/use') ? { slug, install_id: randomUUID() } : undefined,
        ),
        context,
      );
      expect(result.statusCode).toBe(401);
      expect(result.headers?.['www-authenticate']).toContain('oauth-protected-resource');
    }
    for (const path of [
      `/s/${(await w.catalog.get({ slug })).short_id}`,
      `/api/templates/${slug}/preview`,
    ]) {
      const result = await api(event(path), context);
      expect(result.statusCode).toBe(200);
      expect(result.body).not.toContain((await w.catalog.get({ slug })).master_prompt);
      expect(result.body).not.toContain('numbered-spec');
      expect(result.body).not.toContain('master_prompt');
    }
    const preview = discoveryView(await w.catalog.get({ slug }));
    expect(preview).not.toHaveProperty('spec');
    expect(preview).not.toHaveProperty('master_prompt');
    expect(preview.listed).toBe(false);
    expect((await w.catalog.list({})).templates).toEqual([]);
    const mcp = createMcpHandler(w.deps);
    for (const name of ['get_template', 'use_template']) {
      const req = event('/mcp', undefined, {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: { slug } },
      });
      req.headers = {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': PROTOCOL,
      };
      const response = await mcp(req, context);
      expect(response.statusCode).toBe(401);
      expect(JSON.parse(response.body!)).toMatchObject({
        error: { code: -32001, message: 'missing_token' },
      });
    }
  });
  it('protects raw asset paths and delivers original screenshots and review files only with a matching session', async () => {
    const w = await setup();
    const handler = createDeliveryHandler({
      delivery: w.delivery,
      guard: w.guard,
      issuer,
      log: vi.fn(),
    });
    const raw = '/assets/templates/pocket-budget/1.1.0/bundle.mrec';
    expect((await handler(event(raw), context)).statusCode).toBe(401);
    expect(
      (await handler(event(raw, w.token('other', 'api', 'recipes:install')), context)).statusCode,
    ).toBe(403);
    const inspected = await w.delivery.inspect(w.principal('creator'), slug, '1.1.0', false);
    const path = new URL(inspected.bundle_url).pathname;
    expect((await handler(event(path), context)).statusCode).toBe(401);
    expect(
      (await handler(event(path, w.token('other', 'api', 'recipes:install')), context)).statusCode,
    ).toBe(403);
    const own = await handler(event(path, w.token('creator', 'api', 'recipes:install')), context);
    expect(own.statusCode).toBe(200);
    expect(Buffer.isBuffer(own.body)).toBe(true);
    expect(own.headers['cache-control']).toContain('no-store');
    if (inspected.screenshots.length) {
      const image = await handler(
        event(
          new URL(inspected.screenshots[0]!.url).pathname,
          w.token('creator', 'api', 'recipes:install'),
        ),
        context,
      );
      expect(image.statusCode).toBe(200);
      expect(image.headers['content-type']).toMatch(/^image\//);
    }
  });
  it('accepts a signed-in installer without username and issues same-account expiring URLs', async () => {
    const w = await setup(),
      p = w.principal('other');
    const response = await createApiHandler(w.deps)(
      event(`/api/templates/${slug}`, w.token('other', 'api', 'recipes:install')),
      context,
    );
    expect(response.statusCode).toBe(200);
    const content = JSON.parse(response.body!) as { bundle_url: string; master_prompt: string };
    expect(content.master_prompt.length).toBeGreaterThan(0);
    const ticket = new URL(content.bundle_url).pathname.slice('/delivery/'.length);
    const fetched = await w.delivery.read(p, ticket, '192.0.2.77');
    expect(fetched.bytes.subarray(0, 2).toString()).toBe('PK');
    expect(fetched.headers['cache-control']).toContain('no-store');
    await expect(
      w.delivery.read(w.principal('creator'), ticket, '192.0.2.77'),
    ).rejects.toMatchObject({ status: 403, code: 'delivery_owner' });
    await expect(deliveryPrincipal(w.guard(), event('/delivery/' + ticket))).rejects.toMatchObject({
      status: 401,
    });
    for (const resource of ['api', 'mcp']) {
      expect(
        (
          await deliveryPrincipal(
            w.guard(),
            event('/delivery/' + ticket, w.token('other', resource, 'recipes:install')),
          )
        ).sub,
      ).toBe('other');
    }
    w.expire();
    await expect(w.delivery.read(p, ticket, '192.0.2.77')).rejects.toMatchObject({
      status: 403,
      code: 'invalid_delivery',
    });
  });
  it('invalidates issued links on takedown and rejects revoked sessions', async () => {
    const w = await setup();
    const ticket = new URL(await w.delivery.bundle(w.principal('other'), slug)).pathname.slice(10);
    w.put({ ...w.get(`TEMPLATE#${slug}`, 'METADATA')!, status: 'removed' });
    await expect(w.delivery.read(w.principal('other'), ticket, '192.0.2.77')).rejects.toMatchObject(
      { status: 410 },
    );
    const session = [...w.items.values()].find(
      (r) => r.PK === 'USER#other' && r.SK.startsWith('SESSION#'),
    )!;
    w.put({ ...session, revokedAt: '2026-12-09T12:00:00Z' });
    await expect(
      deliveryPrincipal(
        w.guard(),
        event('/delivery/' + ticket, w.token('other', 'mcp', 'recipes:install')),
      ),
    ).rejects.toMatchObject({ status: 401 });
  });
  it('claims old anonymous receipts without recounting and deduplicates new UUIDs per account', async () => {
    const w = await setup(),
      install_id = randomUUID();
    const PK = `ANON_INSTALL#${createHash('sha256').update(`${slug}:${install_id}`).digest('hex')}`;
    w.put({ PK, SK: 'RECEIPT', version: '1.1.0', completed: true });
    w.put({ ...w.get(`TEMPLATE#${slug}`, 'METADATA')!, installCount: 1 });
    const args = { slug, install_id, action: 'complete', applied: true };
    await w.engagement.use(w.principal('other'), args);
    expect(w.get(PK, 'RECEIPT')!.ownerSub).toBe('other');
    await expect(w.engagement.use(w.principal('creator'), args)).rejects.toMatchObject({
      status: 403,
    });
    const second = { slug, install_id: randomUUID() };
    await w.engagement.use(w.principal('other'), second);
    await w.engagement.use(w.principal('other'), { ...second, action: 'complete', applied: true });
    expect(w.get(`TEMPLATE#${slug}`, 'METADATA')!.installCount).toBe(1);
  });
});

describe('harvest detection', () => {
  it('throttles repeated missing-slug probes across pages and preview API', async () => {
    const w = await setup(),
      api = createApiHandler(w.deps);
    for (let i = 0; i < 20; i++) {
      const path = i % 2 ? '/s/AAAAAAAAAAAAAAAAAAAAAA' : '/api/templates/unknown-template/preview';
      expect((await api(event(path), context)).statusCode).toBe(404);
    }
    const denied = await api(event('/s/AAAAAAAAAAAAAAAAAAAAAA'), context);
    expect(denied.statusCode).toBe(429);
    expect(Number(denied.headers?.['retry-after'])).toBeGreaterThan(0);
    expect(w.deps.log).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'harvest_detected', pattern: 'missing_templates' }),
    );
  });

  it('allows repeated normal work, blocks many distinct/guessed slugs and rotates the window', async () => {
    const w = await world(),
      log = vi.fn();
    for (let i = 0; i < 80; i++)
      await harvest(w.catalog.store, '192.0.2.2', 'other', { slug }, 7201, log);
    for (let i = 1; i < 120; i++)
      await harvest(w.catalog.store, '192.0.2.2', 'other', { slug: `guess-${i}` }, 7201, log);
    await expect(
      harvest(w.catalog.store, '192.0.2.2', 'other', { slug: 'guess-120' }, 7201, log),
    ).rejects.toMatchObject({ status: 429, retryAfter: 3599 });
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'harvest_detected', pattern: 'distinct_templates' }),
    );
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/192\.0\.2|other|guess/);
    await harvest(w.catalog.store, '192.0.2.2', 'other', { slug: 'guess-120' }, 10801, log);
  });
  it('enforces account and IP limits independently, including bundle volume', async () => {
    const w = await world();
    for (let i = 0; i < 120; i++)
      await throttle(w.catalog.store, `192.0.2.${i}`, 'other', false, 121);
    await expect(
      throttle(w.catalog.store, '198.51.100.1', 'other', false, 121),
    ).rejects.toMatchObject({ status: 429 });
    for (let i = 0; i < 180; i++)
      await throttle(w.catalog.store, '203.0.113.1', `account-${i}`, false, 181);
    await expect(
      throttle(w.catalog.store, '203.0.113.1', 'new-account', false, 181),
    ).rejects.toMatchObject({ status: 429 });
    const log = vi.fn();
    for (let i = 0; i < 60; i++)
      await harvest(w.catalog.store, '192.0.2.3', undefined, { bundle: true }, 7201, log);
    await expect(
      harvest(w.catalog.store, '192.0.2.3', undefined, { bundle: true }, 7201, log),
    ).rejects.toMatchObject({ status: 429 });
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ pattern: 'bundle_volume' }));
  });
});
