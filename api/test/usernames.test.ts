import { afterAll, describe, expect, it } from 'vitest';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { cleanup } from '../../template-spec/cli/test/fixture';
import { productRoute } from '../src/product/routes';
import { usernameOf } from '../src/product/usernames';
import { bundle, issuer, world } from './support/products';

afterAll(cleanup);
type World = Awaited<ReturnType<typeof world>>;
function unclaim(w: World, sub: string) {
  const profile = w.get(`USER#${sub}`, 'PROFILE')!;
  delete profile.username;
  w.put(profile);
  w.items.delete(`USERNAME#${sub}|CLAIM`);
}
function request(w: World, path: string, input?: unknown, authenticated = true) {
  return productRoute(
    {
      rawPath: path,
      headers: authenticated ? { authorization: `Bearer ${w.token('creator')}` } : {},
      requestContext: { http: { method: input === undefined ? 'GET' : 'POST' } },
      ...(input === undefined ? {} : { body: JSON.stringify(input) }),
    } as unknown as APIGatewayProxyEventV2,
    { ...w, issuer },
  );
}

describe('public username claims', () => {
  it('validates lowercase names, boundary lengths, separators and reserved routes/brands', () => {
    for (const value of [
      'ab',
      'a'.repeat(31),
      'Alice',
      '1alice',
      'alice-',
      'a__b',
      'a-_b',
      ' alice',
      'éclair',
    ])
      expect(() => usernameOf(value)).toThrow(
        expect.objectContaining({ code: 'username_invalid' }),
      );
    for (const value of ['ohhana', 'admin', 'api', 'skill', 'username', 'muse-recipes'])
      expect(() => usernameOf(value)).toThrow(
        expect.objectContaining({ code: 'username_reserved' }),
      );
    for (const value of ['abc', 'a'.repeat(30), 'alice-j', 'alice_j2'])
      expect(usernameOf(value)).toBe(value);
  });

  it('requires authentication, exposes nullable account username and claims an immutable public identity', async () => {
    const w = await world();
    unclaim(w, 'creator');
    await expect(
      request(w, '/api/account/username', { username: 'alice' }, false),
    ).rejects.toBeDefined();
    expect(await request(w, '/api/account')).toMatchObject({ user: { username: null } });
    expect(await request(w, '/api/account/username', { username: 'alice' })).toEqual({
      username: 'alice',
      profile_url: '/@alice',
    });
    expect(await request(w, '/api/account')).toMatchObject({ user: { username: 'alice' } });
    expect(await request(w, '/api/account/username', { username: 'alice' })).toEqual({
      username: 'alice',
      profile_url: '/@alice',
    });
    await expect(request(w, '/api/account/username', { username: 'alice2' })).rejects.toMatchObject(
      { status: 409, code: 'username_taken' },
    );
    expect(w.get('USERNAME#alice2', 'CLAIM')).toBeUndefined();
  });

  it('atomically grants only one account a name and only one name to an account', async () => {
    const w = await world();
    for (const sub of ['creator', 'other']) unclaim(w, sub);
    const results = await Promise.allSettled(
      ['creator', 'other'].map((sub) =>
        w.products.claimUsername(w.principal(sub), { username: 'alice' }),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { code: 'username_taken', status: 409 },
    });
    const winner = String(w.get('USERNAME#alice', 'CLAIM')!.sub);
    const loser = winner === 'creator' ? 'other' : 'creator';
    expect(w.get(`USER#${winner}`, 'PROFILE')!.username).toBe('alice');
    expect(w.get(`USER#${loser}`, 'PROFILE')!.username).toBeUndefined();
    const names = ['second', 'third'];
    const sameUser = await Promise.allSettled(
      names.map((username) => w.products.claimUsername(w.principal(loser), { username })),
    );
    expect(sameUser.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(names.filter((name) => w.get(`USERNAME#${name}`, 'CLAIM'))).toHaveLength(1);
  });

  it('retains the claim across Google sign-in without copying private identity into public attribution', async () => {
    const w = await world();
    unclaim(w, 'creator');
    await w.products.claimUsername(w.principal('creator'), { username: 'alice' });
    const user = await w.auth.signInUser(
      { sub: 'creator', name: 'Private Real Name', email: 'private@example.test' },
      new Date(),
    );
    expect(user.username).toBe('alice');
    const result = await w.products.upload(w.principal('creator'), {
      bundle_base64: bundle('creator', (m) => {
        m.author.display_name = '@alice';
      }).toString('base64'),
    });
    expect(result).toMatchObject({ status: 'draft' });
    expect(w.get('TEMPLATE#pocket-budget', 'METADATA')!.author).toEqual({
      display_name: '@alice',
      username: 'alice',
    });
    await expect(
      w.products.upload(w.principal('other'), {
        bundle_base64: bundle('other', (m) => {
          m.author.display_name = 'Private Real Name';
        }).toString('base64'),
      }),
    ).rejects.toMatchObject({ code: 'validation_failed' });
  });

  it('blocks prepare, upload, update and submit before a username exists', async () => {
    const w = await world();
    unclaim(w, 'creator');
    const p = w.principal('creator');
    for (const action of [
      () => w.products.prepare(p, { bytes: 10 }),
      () => w.products.upload(p, {}),
      () => w.products.upload(p, {}, true),
      () => w.products.submit(p, {}),
    ])
      await expect(action()).rejects.toMatchObject({ status: 403, code: 'username_required' });
    expect(w.objects.size).toBe(0);
    expect([...w.items.keys()].some((key) => key.startsWith('RATE#upload'))).toBe(false);
  });

  it('rechecks draft author on submit and retires deleted usernames without an identity link', async () => {
    const w = await world();
    const p = w.principal('creator');
    await w.products.upload(p, { bundle_base64: bundle().toString('base64') });
    const row = w.get('TEMPLATE#pocket-budget', 'VERSION#1.1.0')!;
    w.objects.set(
      String(row.bundleKey),
      bundle('creator', (m) => {
        m.author.display_name = 'Spoofed creator';
      }),
    );
    await expect(
      w.products.submit(p, { template_id: 'pocket-budget', version: '1.1.0' }),
    ).rejects.toMatchObject({ code: 'validation_failed' });
    await w.products.deleteAccount(p);
    await expect(w.products.claimUsername(p, { username: 'alice' })).rejects.toMatchObject({
      status: 401,
    });
    w.advance(31);
    await w.products.purgeDue();
    const claim = w.get('USERNAME#creator', 'CLAIM')!;
    expect(claim).toMatchObject({ username: 'creator', retired: true });
    expect(claim.sub).toBeUndefined();
    unclaim(w, 'other');
    await expect(
      w.products.claimUsername(w.principal('other'), { username: 'creator' }),
    ).rejects.toMatchObject({ status: 409, code: 'username_taken' });
  });
});
