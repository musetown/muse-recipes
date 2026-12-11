import { Delivery } from '../src/product/delivery';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { APIGatewayProxyEventV2, Context, LambdaFunctionURLEvent } from 'aws-lambda';
import { cleanup } from '../../template-spec/cli/test/fixture';
import { bundle, checks, issuer, world } from './support/products';
import { Engagement } from '../src/product/engagement';
import { creatorId } from '../src/product/service';
import { createApiHandler } from '../src/handlers/templates';
import { createMcpHandler, PROTOCOL } from '../../mcp/src/handler';
import type { Manifest } from '@muse-recipes/template-spec/types';
afterAll(cleanup);
type World = Awaited<ReturnType<typeof world>>;
const slug = 'pocket-budget';
async function publish(w: World, version = '1.1.0', change?: (m: Manifest) => void) {
  const existing = w.get(`TEMPLATE#${slug}`, 'METADATA');
  const history = existing ? (await w.catalog.get({ slug })).changelog : [];
  const bytes = bundle('creator', (m) => {
    m.version = version;
    m.changelog = [
      {
        version,
        date: '2026-12-09',
        type: version === '2.0.0' ? 'breaking' : version === '1.1.1' ? 'fix' : 'feature',
        summary: 'Template content updated.',
      },
      ...(history.length ? history : m.changelog).filter((c) => c.version !== version),
    ];
    change?.(m);
  });
  await w.products.upload(
    w.principal('creator'),
    {
      bundle_base64: bytes.toString('base64'),
      ...(w.get(`TEMPLATE#${slug}`, 'METADATA') ? { template_id: slug } : {}),
    },
    !!w.get(`TEMPLATE#${slug}`, 'METADATA'),
  );
  await w.products.submit(w.principal('creator'), { template_id: slug, version });
  await w.products.review(w.principal('reviewer'), {
    template_id: slug,
    version,
    decision: 'approve',
    checklist: checks,
  });
}
async function setup() {
  const w = await world();
  for (const sub of ['other', 'reviewer', 'creator'])
    w.put({ ...w.get(`USER#${sub}`, 'PROFILE')!, createdAt: '2026-01-01T00:00:00Z' });
  await publish(w);
  return { ...w, engagement: new Engagement(w.products, w.catalog) };
}
function api(
  w: World,
  path: string,
  body?: unknown,
  scope = 'recipes:read recipes:rate recipes:install',
  sub = 'other',
) {
  return createApiHandler({
    ...w,
    issuer,
    delivery: new Delivery(
      w.catalog,
      w.products,
      () => Promise.resolve('test-signing-key-for-delivery-at-least-32'),
      issuer,
    ),
    log: vi.fn(),
    pageAssets: () => Promise.resolve(''),
  })(
    {
      rawPath: path,
      rawQueryString: '',
      headers: sub ? { authorization: `Bearer ${w.token(sub, 'api', scope)}` } : {},
      requestContext: {
        http: { method: body === undefined ? 'GET' : 'POST', sourceIp: '192.0.2.10' },
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    } as unknown as APIGatewayProxyEventV2,
    { awsRequestId: 'm6-test' } as Context,
  );
}
async function mcp(
  w: World,
  name: string,
  args: unknown,
  sub = 'other',
  scope = 'recipes:read recipes:install recipes:rate',
) {
  const result = await createMcpHandler({ ...w, issuer, log: vi.fn() })(
    {
      rawPath: '/mcp',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': PROTOCOL,
        ...(sub ? { authorization: `Bearer ${w.token(sub, 'mcp', scope)}` } : {}),
      },
      requestContext: { http: { method: 'POST', sourceIp: '192.0.2.10' } },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    } as unknown as LambdaFunctionURLEvent,
    { awsRequestId: 'm6-test' } as Context,
  );
  return {
    status: result.statusCode,
    body: JSON.parse(result.body!) as {
      result: {
        structuredContent: {
          rating: { count: number; average: number | null };
          installs: { slot_values: Record<string, unknown> }[];
          updates: Record<string, unknown>[];
        };
      };
    },
  };
}
describe('M6 ratings, counters and private installs', () => {
  it('stores one rating, replaces by delta, computes the arithmetic mean and renders real aggregates', async () => {
    const w = await setup();
    expect((await api(w, '/api/engagement/rate', { template_id: slug, stars: 5 })).statusCode).toBe(
      200,
    );
    expect((await w.catalog.get({ slug })).rating).toEqual({ count: 1, average: 5 });
    await w.engagement.rate(w.principal('reviewer'), { template_id: slug, stars: 3 });
    w.put({ PK: 'USER#third', SK: 'PROFILE', createdAt: '2026-01-01T00:00:00Z' });
    await w.engagement.rate(w.principal('third'), { template_id: slug, stars: 4 });
    expect((await w.catalog.get({ slug })).rating).toEqual({ count: 3, average: 4 });
    const m = w.get(`TEMPLATE#${slug}`, 'METADATA')!;
    w.put({
      ...m,
      PK: 'TEMPLATE#second-recipe',
      slug: 'second-recipe',
      ratingCount: 10,
      ratingSum: 20,
      GSI1SK: 'second',
    });
    // Other templates do not affect this template’s displayed average.
    expect((await w.catalog.get({ slug })).rating.average).toBe(4);
    const changed = await mcp(w, 'rate_template', { template_id: slug, stars: 1 });
    expect(changed.body.result.structuredContent.rating).toEqual({ count: 3, average: 2.7 });
    expect(w.get(`TEMPLATE#${slug}`, 'METADATA')).toMatchObject({
      ratingCount: 3,
      ratingSum: 8,
      ratingDistribution: { '1': 1, '3': 1, '4': 1, '5': 0 },
    });
    const page = await api(w, `/s/${(await w.catalog.get({ slug })).short_id}`, undefined, '', '');
    expect(page.body).toContain('2.7 · 3 ratings');
    expect(page.body).not.toMatch(/written reviews|<textarea/i);
    expect(page.body).not.toContain('creator@example.test');
  }, 15000);
  it('rejects non-whole stars and text, blocks signed-out writes and exposes only the viewer rating', async () => {
    const w = await setup();
    for (const stars of [0, 6, 2.5, -1, '5', null, true]) {
      const response = await api(w, '/api/engagement/rate', { template_id: slug, stars });
      expect(response.statusCode).toBe(400);
    }
    for (const field of ['text', 'review', 'review_text'])
      expect(
        (
          await api(w, '/api/engagement/rate', {
            template_id: slug,
            stars: 5,
            [field]: 'legacy secret review',
          })
        ).statusCode,
      ).toBe(400);
    const denied = await api(w, '/api/engagement/rate', { template_id: slug, stars: 5 }, '', '');
    expect(denied.statusCode).toBe(401);
    expect(JSON.parse(denied.body!)).toMatchObject({ sign_in_url: '/api/auth/login' });
    expect((await w.catalog.get({ slug })).rating).toEqual({ count: 0, average: null });
    await w.engagement.rate(w.principal('other'), { template_id: slug, stars: 5 });
    const row = w.get(`TEMPLATE#${slug}`, 'RATING#other')!;
    w.put({ ...row, text: 'legacy secret review', review: 'legacy secret review' });
    for (const path of [
      `/api/templates/${slug}/preview`,
      `/api/templates/${slug}`,
      `/api/engagement/rating/${slug}`,
    ]) {
      const response = await api(w, path);
      expect(response.statusCode).toBe(200);
      expect(response.body).not.toContain('legacy secret review');
      if (path.startsWith('/api/templates/'))
        expect((JSON.parse(response.body!) as { viewer_rating: number | null }).viewer_rating).toBe(
          5,
        );
    }
    const anonymous = await api(w, `/api/templates/${slug}/preview`, undefined, '', '');
    expect(
      (JSON.parse(anonymous.body!) as { viewer_rating: number | null }).viewer_rating,
    ).toBeNull();
    const other = await api(w, `/api/templates/${slug}/preview`, undefined, undefined, 'reviewer');
    expect((JSON.parse(other.body!) as { viewer_rating: number | null }).viewer_rating).toBeNull();
    const result = await mcp(w, 'get_template', { slug });
    expect(result.body.result.structuredContent).toMatchObject({ viewer_rating: 5 });
    expect(JSON.stringify(result.body)).not.toContain('legacy secret review');
    await w.engagement.rate(w.principal('other'), { template_id: slug, stars: 2 });
    expect((await w.catalog.get({ slug })).rating).toEqual({ count: 1, average: 2 });
    expect(w.get(`TEMPLATE#${slug}`, 'RATING#other')).not.toHaveProperty('text');
  }, 15000);
  it('enforces 24 hours, creator exclusion, scope, current deactivation and rating-change budgets', async () => {
    const w = await setup();
    w.put({ ...w.get('USER#other', 'PROFILE')!, createdAt: w.products.now().toISOString() });
    await expect(
      w.engagement.rate(w.principal('other'), { template_id: slug, stars: 5 }),
    ).rejects.toMatchObject({ code: 'rating_ineligible' });
    expect(
      (await api(w, '/api/engagement/rate', { template_id: slug, stars: 5 }, 'recipes:read'))
        .statusCode,
    ).toBe(403);
    w.advance(1);
    await w.engagement.rate(w.principal('other'), { template_id: slug, stars: 5 });
    await expect(
      w.engagement.rate(w.principal('creator'), { template_id: slug, stars: 5 }),
    ).rejects.toMatchObject({ status: 403 });
    for (const stars of [4, 3, 2])
      await w.engagement.rate(w.principal('other'), { template_id: slug, stars });
    await expect(
      w.engagement.rate(w.principal('other'), { template_id: slug, stars: 1 }),
    ).rejects.toMatchObject({ status: 429 });
    expect(
      (await mcp(w, 'rate_template', { template_id: slug, stars: 5 }, 'creator', 'recipes:read'))
        .status,
    ).toBe(401); // the original session has expired after the full-day advance
    await w.products.deleteAccount(w.principal('other'));
    await expect(w.engagement.use(w.principal('other'), { slug })).rejects.toMatchObject({
      status: 401,
    });
  }, 15000);
  it('counts external full reads/downloads once per identity/day separately from one install and completion', async () => {
    const w = await setup();
    await w.catalog.get({ slug }); // internal page/render reads are not downloads
    expect((await w.products.myTemplates(w.principal('creator'))).templates[0]!.downloads).toBe(0);
    expect((await mcp(w, 'get_template', { slug })).status).toBe(200);
    expect((await api(w, `/api/templates/${slug}`)).statusCode).toBe(200);
    expect((await api(w, `/api/templates/${slug}/download`)).statusCode).toBe(302);
    await Promise.all(Array.from({ length: 5 }, () => w.engagement.download(slug, '192.0.2.44')));
    await w.engagement.use(w.principal('other'), { slug });
    await w.engagement.use(w.principal('other'), { slug });
    await w.engagement.use(w.principal('other'), { slug, action: 'complete', applied: true });
    expect((await w.products.myTemplates(w.principal('creator'))).templates[0]).toMatchObject({
      downloads: 2,
      installs: 1,
    });
    w.advance(1);
    await w.engagement.download(slug, '192.0.2.44');
    expect((await w.products.myTemplates(w.principal('creator'))).templates[0]).toMatchObject({
      downloads: 3,
      installs: 1,
    });
    expect(
      JSON.stringify([...w.items.values()].filter((r) => r.PK.startsWith('RATE#download'))),
    ).not.toContain('192.0.2.');
  }, 15000);
  it('keeps install records and answers owner-only across API, MCP, profiles and account export', async () => {
    const w = await setup();
    const recipe = await w.catalog.get({ slug });
    const slot = recipe.slots[0]!.id;
    await w.engagement.use(w.principal('other'), {
      slug,
      slot_values: { [slot]: 'Private owner answer' },
    });
    expect(
      (await mcp(w, 'my_installs', {})).body.result.structuredContent.installs[0]!.slot_values[
        slot
      ],
    ).toBe('Private owner answer');
    expect(
      (
        JSON.parse((await api(w, '/api/my/installs', undefined, undefined, 'reviewer')).body!) as {
          installs: unknown[];
        }
      ).installs,
    ).toEqual([]);
    expect((await mcp(w, 'my_installs', { sub: 'other' }, 'reviewer')).status).toBe(400);
    const profile = await w.engagement.creator(creatorId('creator'));
    expect(profile.templates).toHaveLength(1);
    expect(JSON.stringify(profile)).not.toMatch(/Private owner answer|ownerSub|email|USER#/);
    await w.products.upload(w.principal('creator'), {
      bundle_base64: bundle('creator', (m) => {
        m.slug = 'private-draft';
        m.id = 'template:private-draft';
      }).toString('base64'),
    });
    expect((await w.engagement.creator(creatorId('creator'))).templates).toHaveLength(1);
    await expect(
      w.engagement.use(w.principal('other'), { slug: 'private-draft' }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      w.engagement.rate(w.principal('other'), { template_id: 'private-draft', stars: 3 }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      new Delivery(
        w.catalog,
        w.products,
        () => Promise.resolve('test-signing-key-for-delivery-at-least-32'),
        issuer,
      ).bundle(w.principal('other'), 'private-draft'),
    ).rejects.toMatchObject({ status: 404 });
    expect((await api(w, `/creator/${creatorId('creator')}`, undefined, '', '')).body).toContain(
      'Used 1 times',
    );
  }, 15000);
  it('prepares and applies all bump classes, preserving answers/data and showing major migration details; supports pin and rollback', async () => {
    const w = await setup(),
      p = w.principal('other');
    const first = await w.catalog.get({ slug }),
      id = first.slots[0]!.id;
    const space = {
      template: first,
      slots: { [id]: 'Owner answer' } as Record<string, unknown>,
      data: { progress: [1, 2, 3], notes: 'Private' },
      personalisations: { color: 'blue' },
    };
    const originalData = structuredClone(space.data),
      originalPersonal = structuredClone(space.personalisations);
    await w.engagement.use(p, { slug, slot_values: space.slots });
    // This client emulator replaces template content only, then acknowledges the actual apply.
    for (const version of ['1.1.1', '1.2.0', '2.0.0']) {
      await publish(w, version);
      const check = await mcp(w, 'check_for_updates', {
        installed: [{ template_id: slug, version: space.template.version }],
      });
      expect(check.body.result.structuredContent.updates[0]).toMatchObject({
        status: 'update_available',
        latest_version: version,
        class: version === '1.1.1' ? 'patch' : version === '1.2.0' ? 'minor' : 'major',
      });
      const old = space.template.version;
      const plan = await w.engagement.use(p, { slug, action: 'update' });
      if (plan.status !== 'ready_to_apply' || !('operation_id' in plan))
        throw new Error('Missing plan');
      expect(w.get('USER#other', `INSTALL#${slug}`)!.version).toBe(old);
      expect(plan.slot_values![id]).toBe('Owner answer');
      space.template = plan.template!;
      space.slots = plan.slot_values!;
      const applied = await w.engagement.use(p, {
        slug,
        action: 'confirm',
        operation_id: plan.operation_id,
        applied: true,
        safety: 'preserves_user_data',
      });
      expect(applied.install!.installed_version).toBe(version);
      if (version === '2.0.0')
        expect('migration_summary' in applied && applied.migration_summary).toContain('Migration:');
      expect(space.data).toEqual(originalData);
      expect(space.personalisations).toEqual(originalPersonal);
    }
    await w.engagement.use(p, { slug, action: 'pin' });
    await publish(w, '2.1.0');
    expect(await w.engagement.use(p, { slug, action: 'update' })).toMatchObject({
      status: 'pinned',
      latest_version: '2.1.0',
    });
    const rollback = await w.engagement.use(p, { slug, action: 'rollback' });
    if (!('operation_id' in rollback)) throw new Error('Missing rollback');
    space.template = rollback.template!;
    space.slots = rollback.slot_values!;
    const result = await w.engagement.use(p, {
      slug,
      action: 'confirm',
      operation_id: rollback.operation_id,
      applied: true,
      safety: 'preserves_user_data',
    });
    expect(result.install).toMatchObject({
      installed_version: '1.2.0',
      pinned_version: '1.2.0',
      slot_values: { [id]: 'Owner answer' },
    });
    expect(space.template.master_prompt).toBe(
      (await w.catalog.get({ slug, version: '1.2.0' })).master_prompt,
    );
    expect(space.data).toEqual(originalData);
    await w.engagement.use(p, { slug, action: 'unpin' });
    expect((await w.engagement.use(p, { slug, action: 'update' })).status).toBe('ready_to_apply');
  }, 25000);
  it('archives removed answers, restores them on rollback, rejects unsafe/stale acknowledgements and expires rollback', async () => {
    const w = await setup(),
      p = w.principal('other');
    const old = await w.catalog.get({ slug }),
      id = old.slots[0]!.id;
    await w.engagement.use(p, { slug, slot_values: { [id]: 'Keep this' } });
    // Published fixture mirrors a reviewed major removal without leaking private values into the artifact.
    const row = w.get(`TEMPLATE#${slug}`, 'VERSION#1.1.0')!;
    const payload = JSON.parse((await w.assets.read(String(row.payloadKey))).toString()) as {
      manifest: Manifest;
      masterPrompt: string;
    };
    payload.manifest.version = '2.0.0';
    payload.manifest.slots = payload.manifest.slots.filter((s: { id: string }) => s.id !== id);
    payload.masterPrompt = 'New template content';
    await w.assets.write(
      'test-major.json',
      Buffer.from(JSON.stringify(payload)),
      'application/json',
    );
    w.put({ ...row, SK: 'VERSION#2.0.0', version: '2.0.0', payloadKey: 'test-major.json' });
    w.put({ ...w.get(`TEMPLATE#${slug}`, 'METADATA')!, currentVersion: '2.0.0' });
    const plan = await w.engagement.use(p, { slug, action: 'update' });
    if (!('operation_id' in plan)) throw new Error('Missing plan');
    await expect(
      w.engagement.use(p, {
        slug,
        action: 'confirm',
        operation_id: plan.operation_id,
        applied: true,
      }),
    ).rejects.toMatchObject({ code: 'safety_required' });
    const applied = await w.engagement.use(p, {
      slug,
      action: 'confirm',
      operation_id: plan.operation_id,
      applied: true,
      safety: 'preserves_user_data',
    });
    expect(applied.install!.archived_slot_values[id]!.value).toBe('Keep this');
    await expect(
      w.engagement.use(p, {
        slug,
        action: 'confirm',
        operation_id: plan.operation_id,
        applied: true,
        safety: 'preserves_user_data',
      }),
    ).rejects.toMatchObject({ code: 'stale_operation' });
    const back = await w.engagement.use(p, { slug, action: 'rollback' });
    expect('slot_values' in back && back.slot_values![id]).toBe('Keep this');
    w.advance(31);
    await w.purger.purgeDue();
    expect(w.get('USER#other', `INSTALL#${slug}`)!.pending).toBeUndefined();
    await expect(w.engagement.use(p, { slug, action: 'rollback' })).rejects.toMatchObject({
      code: 'rollback_expired',
    });
    w.advance(60);
    await w.purger.purgeDue();
    expect(w.get('USER#other', `INSTALL#${slug}`)!.archivedSlotValues).toEqual({});
  }, 15000);
  it('removes real M6 ratings, their distributions and private installs during the M5 deletion purge', async () => {
    const w = await setup();
    await w.engagement.use(w.principal('other'), { slug });
    await w.engagement.rate(w.principal('other'), { template_id: slug, stars: 4 });
    expect(w.get(`TEMPLATE#${slug}`, 'RATING#other')).toMatchObject({
      verifiedInstall: true,
      GSI2PK: 'ACTOR#other',
    });
    await w.products.deleteAccount(w.principal('other'));
    w.advance(30);
    await w.purger.purgeDue();
    expect(w.get('USER#other', `INSTALL#${slug}`)).toBeUndefined();
    expect(w.get(`TEMPLATE#${slug}`, 'RATING#other')).toBeUndefined();
    expect(w.get(`TEMPLATE#${slug}`, 'METADATA')).toMatchObject({
      ratingCount: 0,
      ratingSum: 0,
      ratingDistribution: { '4': 0 },
    });
  }, 15000);
  it('invalidates a prepared update when answers or the pin change without replacing saved values', async () => {
    const w = await setup(),
      p = w.principal('other');
    const first = await w.catalog.get({ slug }),
      id = first.slots[0]!.id;
    await w.engagement.use(p, { slug, slot_values: { [id]: 'Original answer' } });
    await publish(w, '1.2.0');
    const prepare = async () => {
      const plan = await w.engagement.use(p, { slug, action: 'update' });
      if (!('operation_id' in plan) || !plan.operation_id) throw new Error('Missing plan');
      return { ...plan, operation_id: plan.operation_id };
    };
    const confirm = (operation_id: string) =>
      w.engagement.use(p, {
        slug,
        action: 'confirm',
        operation_id,
        applied: true,
        safety: 'preserves_user_data',
      });
    const oldPlan = await prepare();
    await w.engagement.use(p, { slug, action: 'slots', slot_values: { [id]: 'Changed answer' } });
    await expect(confirm(oldPlan.operation_id)).rejects.toMatchObject({ code: 'stale_operation' });
    const nextPlan = await prepare();
    expect(nextPlan.slot_values[id]).toBe('Changed answer');
    await w.engagement.use(p, { slug, action: 'pin' });
    await expect(confirm(nextPlan.operation_id)).rejects.toMatchObject({ code: 'stale_operation' });
    expect(w.get('USER#other', `INSTALL#${slug}`)).toMatchObject({
      version: '1.1.0',
      pinnedVersion: '1.1.0',
    });
    await w.engagement.use(p, { slug, action: 'unpin' });
    const latestPlan = await prepare();
    await confirm(latestPlan.operation_id);
    expect((await w.engagement.myInstalls(p)).installs[0]!.slot_values[id]).toBe('Changed answer');
  }, 15000);
  it('shows distributions only at ten real votes and preserves aggregates under conflicting writes', async () => {
    const w = await setup();
    for (let i = 0; i < 10; i++) {
      const sub = `voter-${i}`;
      w.put({ PK: `USER#${sub}`, SK: 'PROFILE', createdAt: '2026-01-01T00:00:00Z' });
      await w.engagement.rate(w.principal(sub), { template_id: slug, stars: 4 });
      const rating = (await w.catalog.get({ slug })).rating;
      expect(rating.distribution).toEqual(i === 9 ? { '4': 10 } : undefined);
    }
    expect((await w.products.reviewQueue(w.principal('reviewer'))).rating_flags[0]).toMatchObject({
      slug,
      rating_count: 10,
    });
    const results = await Promise.allSettled(
      [1, 2].map((stars) =>
        w.engagement.rate(w.principal('voter-0'), { template_id: slug, stars }),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const vote = w.get(`TEMPLATE#${slug}`, 'RATING#voter-0')!;
    expect(w.get(`TEMPLATE#${slug}`, 'METADATA')).toMatchObject({
      ratingCount: 10,
      ratingSum: 36 + Number(vote.stars),
    });
  }, 15000);
});
