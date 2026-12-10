import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { GetCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { listOptions } from '../src/catalog/service';
import { throttle } from '../src/catalog/rate-limit';
import { fixture } from './support/catalog';

describe('published catalog with mocked DynamoDB', () => {
  it('reads the seeded recipe summary and exact generated prompt without private metadata', async () => {
    const f = await fixture();
    const list = await f.catalog.list({});
    expect(list.templates).toHaveLength(1);
    expect(list.templates[0]).toMatchObject({
      id: 'template:apartment-gym-workout',
      version: '1.0.1',
      title: 'Apartment Gym Workout',
      rating: { count: 0, average: null },
    });
    expect(list.next_cursor).toBeNull();
    const detail = await f.catalog.get({ id: f.seed.metadata.id });
    expect(detail.master_prompt).toBe(
      await readFile(
        new URL('../../templates/apartment-gym-workout/prompt.txt', import.meta.url),
        'utf8',
      ),
    );
    expect(detail.slots).toHaveLength(5);
    // Only screenshots captured into the bundle (sha256 recorded) are listed.
    expect(detail.screenshots.map((s) => s.url.split('/').pop())).toEqual([
      '01-home.png',
      '02-workouts.png',
      '03-workout-detail.png',
      '04-player.png',
      '05-exercise-detail.png',
      '06-tips.png',
    ]);
    expect(detail.verification.fidelity_score).toBe(0);
    expect(JSON.stringify(list)).not.toMatch(/PK|SK|ownerSub|email/);
    expect(
      f.send.mock.calls.some(([c]) => c instanceof QueryCommand && c.input.IndexName === 'GSI1'),
    ).toBe(true);
    const reads = f.send.mock.calls.map(([c]) => c).filter((c) => c instanceof GetCommand);
    expect(reads.every((c) => c.input.ConsistentRead)).toBe(true);
  });
  it('exposes recorded downloads without inventing missing counts', async () => {
    const f = await fixture();
    expect((await f.catalog.get({ slug: f.seed.metadata.slug })).downloads).toBeNull();
    f.put({ ...f.seed.metadata, downloadCount: 0 });
    expect((await f.catalog.list({})).templates[0]?.downloads).toBe(0);
    f.put({ ...f.seed.metadata, downloadCount: 42 });
    expect((await f.catalog.get({ slug: f.seed.metadata.slug })).downloads).toBe(42);
  });
  it('sorts/filter/paginates globally with deterministic ties and filter-bound cursors', async () => {
    const f = await fixture();
    for (const [slug, installs, created] of [
      ['alpha', 10, '2026-12-01'],
      ['beta', 20, '2026-12-02'],
    ] as const) {
      f.put({
        ...f.seed.metadata,
        PK: `TEMPLATE#${slug}`,
        id: `template:${slug}`,
        slug,
        installCount: installs,
        createdAt: created,
      });
    }
    const first = await f.catalog.list({ limit: 1, sort: 'popular' });
    expect(first.templates[0]?.slug).toBe('beta');
    const next = await f.catalog.list({ limit: 1, sort: 'popular', cursor: first.next_cursor });
    expect(next.templates[0]?.slug).toBe('alpha');
    await expect(
      f.catalog.list({ limit: 1, sort: 'newest', cursor: first.next_cursor }),
    ).rejects.toMatchObject({ status: 400 });
    expect((await f.catalog.list({ category: 'finance' })).templates).toEqual([]);
    expect(
      (await f.catalog.list({ tags: ['strength'], query: 'apartment' })).templates,
    ).toHaveLength(3);
    expect((await f.catalog.list({ tags: ['missing'] })).templates).toEqual([]);
  });
  it.each(['draft', 'in_review', 'removed', 'deprecated'] as const)(
    'hides %s items even if the GSI still contains their old row',
    async (status) => {
      const f = await fixture();
      f.put({ ...f.seed.metadata, status });
      // Force a stale published GSI projection; the base-table read decides visibility.
      f.send.mockImplementationOnce(() => Promise.resolve({ Items: [f.seed.metadata] }));
      expect((await f.catalog.list({})).templates).toEqual([]);
      if (status !== 'deprecated')
        await expect(f.catalog.get({ slug: f.seed.metadata.slug })).rejects.toMatchObject({
          status: status === 'removed' ? 410 : 404,
        });
      else expect((await f.catalog.get({ slug: f.seed.metadata.slug })).status).toBe('deprecated');
    },
  );
  it('never exposes draft versions, missing versions or arbitrary keys', async () => {
    const f = await fixture();
    f.put({ ...f.seed.version, status: 'draft' });
    await expect(f.catalog.get({ slug: f.seed.metadata.slug })).rejects.toMatchObject({
      status: 404,
    });
    await expect(f.catalog.get({ slug: '../users' })).rejects.toMatchObject({ status: 400 });
    await expect(
      f.catalog.get({ slug: f.seed.metadata.slug, version: '1.0.0' }),
    ).rejects.toMatchObject({ status: 404 });
  });
  it.each([
    { limit: 0 },
    { limit: 51 },
    { limit: '2' },
    { limit: 1.5 },
    { sort: 'invalid' },
    { tags: 'fitness' },
    { query: 'x'.repeat(101) },
    { cursor: 'invalid' },
    { extra: true },
  ])('refuses invalid listing inputs: %j', async (args) => {
    const f = await fixture();
    await expect(f.catalog.list(args)).rejects.toMatchObject({ status: 400 });
  });
  it('queries every GSI page and refuses a catalog exceeding the bounded v1 capacity', async () => {
    const f = await fixture();
    f.send.mockResolvedValueOnce({
      Items: [f.seed.metadata],
      LastEvaluatedKey: { PK: 'page1', SK: 'METADATA' },
    });
    f.send.mockResolvedValueOnce({ Items: [f.seed.metadata] });
    expect(await f.store.published()).toHaveLength(2);
    expect((f.send.mock.calls[1]?.[0] as QueryCommand).input.ExclusiveStartKey).toEqual({
      PK: 'page1',
      SK: 'METADATA',
    });
    f.send.mockResolvedValueOnce({ Items: Array.from({ length: 2001 }, () => f.seed.metadata) });
    await expect(f.store.published()).rejects.toMatchObject({ status: 503 });
  });
  it('exports normalized default listing options', () =>
    expect(listOptions({})).toEqual({ sort: 'popular', limit: 20 }));
});

describe('update comparison', () => {
  it.each([
    ['1.0.0', '1.0.1', 'patch'],
    ['1.0.9', '1.1.0', 'minor'],
    ['1.9.0', '2.0.0', 'major'],
    ['1.9.0', '1.10.0', 'minor'],
  ])('compares %s → %s numerically as %s', async (installed, latest, bump) => {
    const f = await fixture();
    f.put({ ...f.seed.metadata, currentVersion: latest });
    f.put({ ...f.seed.version, SK: `VERSION#${latest}`, version: latest });
    const result = await f.catalog.updates({
      installed: [{ template_id: f.seed.metadata.id, version: installed }],
    });
    expect(result.updates[0]).toMatchObject({
      status: 'update_available',
      class: bump,
      latest_version: latest,
    });
  });
  it('handles equal, ahead, unavailable and deprecated templates without leaking drafts', async () => {
    const f = await fixture();
    const installed = (version: string, template_id = f.seed.metadata.id) => ({
      installed: [{ template_id, version }],
    });
    expect((await f.catalog.updates(installed('1.0.1'))).updates[0]?.status).toBe('up_to_date');
    expect((await f.catalog.updates(installed('2.0.0'))).updates[0]?.status).toBe('ahead');
    expect((await f.catalog.updates(installed('1.0.0', 'missing'))).updates[0]?.status).toBe(
      'unavailable',
    );
    for (const status of ['draft', 'removed', 'deprecated'] as const) {
      f.put({ ...f.seed.metadata, status });
      expect((await f.catalog.updates(installed('1.0.0'))).updates[0]?.status).toBe(
        status === 'deprecated' ? 'deprecated' : 'unavailable',
      );
    }
    await expect(
      f.catalog.updates({ installed: [{ template_id: 'x', version: '1.0' }] }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      f.catalog.updates({
        installed: Array.from({ length: 51 }, () => ({ template_id: 'x', version: '1.0.0' })),
      }),
    ).rejects.toMatchObject({ status: 400 });
  });
  it('returns only changes newer than the installed version', async () => {
    const f = await fixture();
    const result = await f.catalog.updates({
      installed: [{ template_id: f.seed.metadata.id, version: '1.0.0' }],
    });
    const update = result.updates[0];
    if (!update || !('changelog' in update)) throw new Error('Expected update changelog');
    expect(update.changelog.map((c) => c.version)).toEqual(['1.0.1']);
  });
});

describe('distributed throttling', () => {
  it('uses conditional minute counters, hashed identities, expiry and the documented quotas', async () => {
    const f = await fixture();
    await throttle(f.store, '192.0.2.1', undefined, false, 121);
    await throttle(f.store, '192.0.2.1', 'test-user', false, 121);
    await throttle(f.store, '192.0.2.1', 'test-user', true, 121);
    const inputs = f.send.mock.calls.map(([c]) => (c as UpdateCommand).input);
    expect(inputs.map((c) => c.ExpressionAttributeValues?.[':limit'] as unknown)).toEqual([
      180, 180, 120, 30, 30,
    ]);
    expect(inputs[0]?.Key?.PK).toMatch(/^RATE#[a-f0-9]{64}$/);
    expect(inputs[0]).toMatchObject({
      Key: { SK: 'MINUTE#2' },
      ConditionExpression: 'attribute_not_exists(#count) OR #count < :limit',
      ExpressionAttributeValues: { ':ttl': 240 },
    });
    expect(JSON.stringify(inputs)).not.toContain('192.0.2.1');
    expect(JSON.stringify(inputs)).not.toContain('test-user');
    f.deny();
    await expect(throttle(f.store, '192.0.2.1', undefined, false, 121)).rejects.toMatchObject({
      status: 429,
      retryAfter: 59,
    });
  });
  it('fails closed on database errors rather than granting unlimited requests', async () => {
    const f = await fixture();
    f.send.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(throttle(f.store, '192.0.2.1', undefined)).rejects.toThrow('database unavailable');
  });
});
