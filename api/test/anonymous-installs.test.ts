import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { recipeSeed } from '../seed/recipe';
import { Engagement } from '../src/product/engagement';
import { creatorId } from '../src/product/service';
import { world } from './support/products';

async function setup() {
  const w = await world();
  const seed = await recipeSeed();
  w.put({ ...seed.metadata, ownerSub: 'creator' });
  w.put({ ...seed.version });
  return {
    ...w,
    seed,
    slug: seed.metadata.slug,
    engagement: new Engagement(w.products, w.catalog),
  };
}

describe('signed-in local installs and legacy receipts', () => {
  it('fetches a published template without a username and counts only verified completion once', async () => {
    const w = await setup();
    const input = { slug: w.slug, install_id: randomUUID() };
    const result = await w.engagement.use(w.principal('other'), input);
    expect(result).toMatchObject({
      status: 'ready_to_build',
      install_id: input.install_id,
      state_storage: 'local',
      build_completed: false,
      template: { id: w.seed.metadata.id, version: w.seed.version.version },
    });
    expect(w.get(w.seed.metadata.PK, 'METADATA')!.installCount).toBe(0);
    await expect(
      w.engagement.use(w.principal('other'), { ...input, action: 'complete' }),
    ).rejects.toMatchObject({
      status: 400,
    });
    expect(w.get(w.seed.metadata.PK, 'METADATA')!.installCount).toBe(0);
    expect(
      await w.engagement.use(w.principal('other'), { ...input, action: 'complete', applied: true }),
    ).toMatchObject({
      status: 'complete',
      build_completed: true,
    });
    await w.engagement.use(w.principal('other'), { ...input, action: 'complete', applied: true });
    w.advance(500);
    await w.engagement.use(w.principal('other'), { ...input, action: 'complete', applied: true });
    expect(w.get(w.seed.metadata.PK, 'METADATA')!.installCount).toBe(1);
    const receipts = [...w.items.values()].filter((r) => r.PK.startsWith('ANON_INSTALL#'));
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({ ownerSub: 'other', completed: true });
    expect(receipts[0]).not.toHaveProperty('slotValues');
    expect(JSON.stringify(receipts)).not.toContain(input.install_id);
    expect(await w.engagement.myInstalls(w.principal('other'))).toEqual({ installs: [] });
  });

  it('deduplicates UUID case, parallel retries and concurrent distinct completions atomically', async () => {
    const w = await setup();
    const input = { slug: w.slug, install_id: randomUUID() };
    await Promise.all(
      Array.from({ length: 8 }, () => w.engagement.use(w.principal('other'), input)),
    );
    await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        w.engagement.use(w.principal('other'), {
          ...input,
          install_id: index % 2 ? input.install_id.toUpperCase() : input.install_id,
          action: 'complete',
          applied: true,
        }),
      ),
    );
    const others = Array.from({ length: 12 }, () => ({ slug: w.slug, install_id: randomUUID() }));
    await Promise.all(others.map((args) => w.engagement.use(w.principal('other'), args)));
    await Promise.all(
      others.map((args) =>
        w.engagement.use(w.principal('other'), { ...args, action: 'complete', applied: true }),
      ),
    );
    expect(w.get(w.seed.metadata.PK, 'METADATA')!.installCount).toBe(1);
  });

  it('retains the fetched version across releases and rejects completing a different version or unknown install', async () => {
    const w = await setup();
    const input = { slug: w.slug, install_id: randomUUID() };
    await expect(
      w.engagement.use(w.principal('other'), { ...input, action: 'complete', applied: true }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'install_required',
    });
    await w.engagement.use(w.principal('other'), input);
    w.put({ ...w.seed.version, SK: 'VERSION#2.0.0', version: '2.0.0' });
    w.put({ ...w.get(w.seed.metadata.PK, 'METADATA')!, currentVersion: '2.0.0' });
    expect(await w.engagement.use(w.principal('other'), input)).toMatchObject({
      installed_version: w.seed.version.version,
      template: { version: w.seed.version.version },
    });
    await expect(
      w.engagement.use(w.principal('other'), {
        ...input,
        version: '2.0.0',
        action: 'complete',
        applied: true,
      }),
    ).rejects.toMatchObject({
      code: 'version_mismatch',
    });
    await w.engagement.use(w.principal('other'), { ...input, action: 'complete', applied: true });
    expect(w.get(w.seed.metadata.PK, 'METADATA')!.installCount).toBe(1);
  });

  it('cannot expose drafts, unpublished versions or removed templates and never counts them', async () => {
    const w = await setup();
    const input = { slug: w.slug, install_id: randomUUID() };
    await w.engagement.use(w.principal('other'), input);
    for (const status of ['draft', 'submitted', 'removed']) {
      w.put({ ...w.get(w.seed.metadata.PK, 'METADATA')!, status });
      for (const args of [input, { ...input, action: 'complete', applied: true }])
        await expect(w.engagement.use(w.principal('other'), args)).rejects.toMatchObject({
          status: status === 'removed' ? 410 : 404,
        });
      expect(w.get(w.seed.metadata.PK, 'METADATA')!.installCount).toBe(0);
    }
    w.put({ ...w.seed.metadata });
    w.put({ ...w.seed.version, status: 'draft' });
    await expect(w.engagement.use(w.principal('other'), input)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('rejects private answers, unsupported local actions and malformed or oversized identifiers', async () => {
    const w = await setup();
    const input = { slug: w.slug, install_id: randomUUID() };
    for (const field of ['slot_values', 'owner', 'sub', 'history', 'source'])
      await expect(
        w.engagement.use(w.principal('other'), { ...input, [field]: 'private' }),
      ).rejects.toMatchObject({ status: 400 });
    for (const action of ['update', 'rollback', 'pin', 'unpin', 'slots', 'confirm'])
      await expect(
        w.engagement.use(w.principal('other'), { ...input, action }),
      ).rejects.toMatchObject({
        status: 400,
        code: 'local_state_required',
      });
    for (const install_id of [
      '',
      'a'.repeat(100000),
      {},
      null,
      '00000000-0000-0000-0000-000000000000',
    ])
      await expect(
        w.engagement.use(w.principal('other'), { ...input, install_id }),
      ).rejects.toMatchObject({
        status: 400,
      });
    for (const version of ['', '1.0', '1'.repeat(100000), null])
      await expect(
        w.engagement.use(w.principal('other'), { ...input, version }),
      ).rejects.toMatchObject({
        status: 400,
      });
    await expect(
      w.engagement.use(w.principal('other'), { ...input, applied: true }),
    ).rejects.toMatchObject({
      status: 400,
    });
    expect([...w.items.values()].filter((r) => r.PK.startsWith('ANON_INSTALL#'))).toEqual([]);
  });
});

describe('username creator profiles', () => {
  it('returns a claimed public username, filters unpublished templates and retains legacy handles', async () => {
    const w = await setup();
    w.put({ PK: 'USERNAME#creator-name', SK: 'CLAIM', sub: 'creator', username: 'creator-name' });
    w.put({ ...w.get('USER#creator', 'PROFILE')!, username: 'creator-name' });
    const profile = await w.engagement.creator('creator-name');
    expect(profile).toMatchObject({ handle: 'creator-name', display_name: '@creator-name' });
    expect(profile.templates).toHaveLength(1);
    expect(JSON.stringify(profile)).not.toMatch(/ownerSub|email|USER#/);
    expect((await w.engagement.creator(creatorId('creator'))).templates).toHaveLength(1);
    w.put({ ...w.get(w.seed.metadata.PK, 'METADATA')!, status: 'draft' });
    expect(await w.engagement.creator('creator-name')).toMatchObject({
      templates: [],
      installs: 0,
    });
  });

  it('rejects retired claims, inactive accounts and username/profile mismatches', async () => {
    const w = await setup();
    for (const claim of [
      { username: 'creator-name', retired: true },
      { username: 'creator-name', sub: 'missing' },
      { username: 'creator-name', sub: 'creator' },
    ]) {
      w.put({ PK: 'USERNAME#creator-name', SK: 'CLAIM', ...claim });
      await expect(w.engagement.creator('creator-name')).rejects.toMatchObject({ status: 404 });
    }
    w.put({
      ...w.get('USER#creator', 'PROFILE')!,
      username: 'creator-name',
      deletedAt: '2026-12-09',
    });
    await expect(w.engagement.creator('creator-name')).rejects.toMatchObject({ status: 404 });
    await expect(w.engagement.creator('invalid--name')).rejects.toMatchObject({ status: 404 });
  });
});
