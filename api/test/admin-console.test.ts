import { afterAll, describe, expect, it, vi } from 'vitest';
import type { APIGatewayProxyEventV2, Context } from 'aws-lambda';
import { COOKIES } from '@muse-recipes/auth/config';
import { cleanup } from '../../template-spec/cli/test/fixture';
import { createApiHandler } from '../src/handlers/templates';
import { bundle, checks, issuer, world } from './support/products';

const context = { awsRequestId: 'admin-console-test' } as Context;
afterAll(cleanup);

type World = Awaited<ReturnType<typeof world>>;

function call(
  w: World,
  path: string,
  options: { sub?: string; body?: unknown; cookieOrigin?: string } = {},
) {
  const [rawPath = '', rawQueryString = ''] = path.split('?');
  const token = w.token(options.sub ?? 'reviewer', 'api', 'recipes:read recipes:create');
  return createApiHandler({ ...w, issuer, log: vi.fn() })(
    {
      rawPath,
      rawQueryString,
      headers:
        options.cookieOrigin === undefined
          ? { authorization: `Bearer ${token}` }
          : { origin: options.cookieOrigin },
      ...(options.cookieOrigin === undefined ? {} : { cookies: [`${COOKIES.access}=${token}`] }),
      requestContext: {
        http: { method: options.body === undefined ? 'GET' : 'POST', sourceIp: '192.0.2.1' },
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    } as unknown as APIGatewayProxyEventV2,
    context,
  );
}
const read = async <T>(w: World, path: string) => {
  const response = await call(w, path);
  expect(response.statusCode).toBe(200);
  return JSON.parse(response.body!) as T;
};
const makeAdmin = (w: World) => w.put({ ...w.get('USER#reviewer', 'PROFILE')!, role: 'admin' });
async function submit(w: World) {
  await w.products.upload(w.principal('creator'), { bundle_base64: bundle().toString('base64') });
  await w.products.submit(w.principal('creator'), {
    template_id: 'pocket-budget',
    version: '1.1.0',
  });
}

const PATHS = [
  '/api/admin/overview',
  '/api/admin/submissions',
  '/api/admin/users',
  '/api/admin/users/creator',
];

describe('admin console views', () => {
  it('refuses everyone whose stored role is not admin, whatever their token says', async () => {
    const w = await world();
    for (const path of PATHS) {
      for (const sub of ['creator', 'reviewer'])
        expect((await call(w, path, { sub })).statusCode).toBe(403);
      const anonymous = await createApiHandler({ ...w, issuer, log: vi.fn() })(
        {
          rawPath: path,
          rawQueryString: '',
          headers: {},
          requestContext: { http: { method: 'GET', sourceIp: '192.0.2.1' } },
        } as unknown as APIGatewayProxyEventV2,
        context,
      );
      expect(anonymous.statusCode).toBe(401);
    }
    // Promoted in the table: the same token now works. Demoted: it stops at once.
    makeAdmin(w);
    for (const path of PATHS) expect((await call(w, path)).statusCode).toBe(200);
    w.put({ ...w.get('USER#reviewer', 'PROFILE')!, role: 'reviewer' });
    for (const path of PATHS) expect((await call(w, path)).statusCode).toBe(403);
  });

  it('is read-only and has no other paths', async () => {
    const w = await world();
    makeAdmin(w);
    expect((await call(w, '/api/admin/overview', { body: {} })).statusCode).toBe(404);
    expect((await call(w, '/api/admin/users/creator/extra')).statusCode).toBe(404);
    expect((await call(w, '/api/admin/nothing')).statusCode).toBe(404);
  });

  it('counts users, submissions, downloads and uses, and lists what happened recently', async () => {
    const w = await world();
    makeAdmin(w);
    let overview = await read<{
      totals: Record<string, number>;
      recent: { type: string; title: string; slug: string | null }[];
      top_templates: { slug: string; downloads: number; uses: number }[];
      truncated: boolean;
    }>(w, '/api/admin/overview');
    expect(overview.totals).toEqual({
      users: 3,
      new_users_7d: 3,
      submissions: 0,
      submissions_7d: 0,
      pending_submissions: 0,
      templates_live: 0,
      templates_listed: 0,
      downloads: 0,
      uses: 0,
    });
    expect(overview.truncated).toBe(false);

    await submit(w);
    // Two of the three signed up more than a week ago.
    for (const sub of ['creator', 'other'])
      w.put({ ...w.get(`USER#${sub}`, 'PROFILE')!, createdAt: '2026-11-20T00:00:00.000Z' });
    overview = await read(w, '/api/admin/overview');
    expect(overview.totals).toMatchObject({
      users: 3,
      new_users_7d: 1,
      submissions: 1,
      submissions_7d: 1,
      pending_submissions: 1,
      // Review first: a submitted template is not live until Ohhana approves it.
      templates_live: 0,
      templates_listed: 0,
      downloads: 0,
      uses: 0,
    });
    expect(overview.top_templates).toEqual([]);
    expect(overview.recent).toContainEqual(
      expect.objectContaining({ type: 'submission', slug: 'pocket-budget', user_id: 'creator' }),
    );
    // Newest first: the two backdated sign-ups come last.
    expect(overview.recent.slice(-2).map((r) => r.type)).toEqual(['signup', 'signup']);
    expect(overview.recent.filter((r) => r.type === 'signup')).toHaveLength(3);

    const history = await read<{
      submissions: { slug: string; state: string; owner: { id: string } }[];
    }>(w, '/api/admin/submissions');
    expect(history.submissions).toEqual([
      expect.objectContaining({
        slug: 'pocket-budget',
        version: '1.1.0',
        state: 'pending',
        owner: expect.objectContaining({ id: 'creator' }) as unknown,
      }),
    ]);

    // Accepted: now it is live and listed, and its downloads and uses count.
    expect(
      (
        await call(w, '/api/admin/review/decision', {
          body: {
            template_id: 'pocket-budget',
            version: '1.1.0',
            decision: 'approve',
            checklist: checks,
          },
        })
      ).statusCode,
    ).toBe(200);
    const m = w.get('TEMPLATE#pocket-budget', 'METADATA')!;
    w.put({ ...m, downloadCount: 7, installCount: 4 });
    overview = await read(w, '/api/admin/overview');
    expect(overview.totals).toMatchObject({
      submissions: 1,
      pending_submissions: 0,
      templates_live: 1,
      templates_listed: 1,
      downloads: 7,
      uses: 4,
    });
    expect(overview.top_templates).toEqual([
      expect.objectContaining({ slug: 'pocket-budget', downloads: 7, uses: 4 }),
    ]);
    expect(
      (await read<{ submissions: { state: string }[] }>(w, '/api/admin/submissions')).submissions,
    ).toEqual([expect.objectContaining({ slug: 'pocket-budget', state: 'accepted' })]);
  });

  it('searches users by name, email, username or id and shows one user in detail', async () => {
    const w = await world();
    makeAdmin(w);
    await submit(w);
    type Users = { users: { id: string; templates: number; email: string }[]; matched: number };
    const all = await read<Users & { total: number }>(w, '/api/admin/users');
    expect(all.total).toBe(3);
    expect(all.users.map((u) => u.id).sort()).toEqual(['creator', 'other', 'reviewer']);
    expect(all.users.find((u) => u.id === 'creator')).toMatchObject({
      templates: 1,
      email: 'creator@example.test',
      role: 'user',
      username: 'creator',
    });
    for (const [query, ids] of [
      ['OTHER@example', ['other']],
      ['@reviewer', ['reviewer']],
      ['test reviewer', ['reviewer']],
      ['nobody-at-all', []],
    ] as const)
      expect(
        (await read<Users>(w, `/api/admin/users?query=${encodeURIComponent(query)}`)).users.map(
          (u) => u.id,
        ),
      ).toEqual(ids);
    expect((await call(w, `/api/admin/users?query=${'x'.repeat(201)}`)).statusCode).toBe(400);

    const detail = await read<{
      user: { id: string; email: string };
      templates: { slug: string; status: string }[];
      activity: Record<string, number>;
    }>(w, '/api/admin/users/creator');
    expect(detail.user).toMatchObject({ id: 'creator', email: 'creator@example.test' });
    expect(detail.templates).toEqual([expect.objectContaining({ slug: 'pocket-budget' })]);
    expect(detail.activity).toMatchObject({ active_sessions: 1, connected_clients: 1 });
    expect((await call(w, '/api/admin/users/missing')).statusCode).toBe(404);
    expect((await call(w, '/api/admin/users/%00')).statusCode).toBe(404);
  });

  it('accepts cookie writes from the admin console origin and no other', async () => {
    const w = await world();
    makeAdmin(w);
    await submit(w);
    const decision = {
      template_id: 'pocket-budget',
      version: '1.1.0',
      decision: 'request_changes',
      note: 'Please add a clearer description.',
    };
    for (const origin of ['https://evil.example', 'https://admin.ohhana.ai.evil.example', ''])
      expect(
        (await call(w, '/api/admin/review/decision', { body: decision, cookieOrigin: origin }))
          .statusCode,
      ).toBe(401);
    expect(
      (
        await call(w, '/api/admin/review/decision', {
          body: decision,
          cookieOrigin: 'https://admin.ohhana.ai',
        })
      ).statusCode,
    ).toBe(200);
  });
});
