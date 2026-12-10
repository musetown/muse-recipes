import { execFileSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
import {
  browserApi,
  runSignedInSmoke,
  validateConfig,
  type SignedInConfig,
  type SignedInIO,
} from '../../scripts/signed-in-smoke';
import type { SmokeBrowser } from '../../scripts/smoke-browser';

function fixture() {
  const config: SignedInConfig = {
    origin: 'https://ohhana.ai',
    browser: 'http://127.0.0.1:9222',
    reviewerBrowser: 'http://127.0.0.1:9223',
    testEmail: 'test@example.com',
    reviewerEmail: 'reviewer@example.com',
    username: 'smoke_test',
    rating: { slug: 'example', stars: 4, expected: 'eligible' },
    evidenceFile: '/private/new.json',
  };
  const state = {
    username: null as string | null,
    stars: null as number | null,
    canRate: true,
    reviewerRole: 'admin',
    testRole: 'user',
    email: config.testEmail,
    claimFails: false,
    ratingFails: false,
    presignFails: false,
    accountUsernameStale: false,
    submissionsMismatch: false,
    sessionStatus: 200,
  };
  const calls: { path: string; body?: Record<string, unknown>; reviewer: boolean }[] = [];
  const evidence: Record<string, unknown>[] = [];
  const page = (reviewer: boolean): SmokeBrowser => ({
    goto: vi.fn().mockResolvedValue(undefined),
    wait: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    evaluate: async <T>(expression: string): Promise<T> => {
      if (expression.includes('const response = await fetch')) {
        return await (runInNewContext(expression, {
          location: { origin: config.origin },
          AbortSignal,
          fetch: (path: string, options: RequestInit) => {
            expect(options.credentials).toBe('same-origin');
            expect(options.redirect).toBe('error');
            expect(options.headers ?? {}).not.toHaveProperty('Authorization');
            const body = options.body
              ? (JSON.parse(options.body as string) as Record<string, unknown>)
              : undefined;
            calls.push({ path, body, reviewer });
            let status = 200,
              result: unknown;
            if (path === '/api/auth/session') {
              status = state.sessionStatus;
              result = {
                user: {
                  email: reviewer ? config.reviewerEmail : state.email,
                  role: reviewer ? state.reviewerRole : state.testRole,
                },
              };
            } else if (path === '/api/account') {
              result = {
                user: {
                  username: reviewer
                    ? 'reviewer'
                    : state.accountUsernameStale
                      ? null
                      : state.username,
                  public_creator_id: `creator_${'b'.repeat(32)}`,
                },
              };
            } else if (path === '/api/templates/example/preview')
              result = { short_id: 'N5_XMpYDRX6vG2ueFgBf7A' };
            else if (path === '/api/my/templates') result = { templates: [] };
            else if (path === '/api/uploads/presign') {
              status = state.presignFails ? 500 : 200;
              result = {
                upload_id: 'a'.repeat(32),
                url: 'https://muse-recipes-assets-prod.s3.us-west-1.amazonaws.com/',
                fields: {
                  key: `drafts/creator_${'b'.repeat(32)}/${'a'.repeat(32)}.mrec`,
                  'Content-Type': 'application/zip',
                  Policy: 'private-policy',
                  'X-Amz-Signature': 'private-signature',
                },
                expires_in: 900,
              };
            } else if (path === '/api/engagement/rating/example')
              result = {
                stars: state.stars,
                can_rate: state.canRate,
                reason: state.canRate ? null : 'Come back tomorrow',
              };
            else if (path === '/api/engagement/rate') {
              status = 403;
              result = { error: 'rating_ineligible' };
            } else if (
              path === '/api/admin/review' &&
              (!reviewer || state.reviewerRole !== 'admin')
            ) {
              status = 403;
              result = { error: 'forbidden' };
            } else if (path === '/api/admin/review' || path === '/api/review')
              result = { items: [] };
            else throw new Error(`Unexpected API ${path}`);
            return Promise.resolve({ status, json: () => Promise.resolve(result) });
          },
        }) as Promise<T>);
      }
      if (expression.includes('requestSubmit')) {
        if (!state.claimFails) state.username = config.username;
      } else if (expression === `!!document.querySelector('#claim-username')`)
        return (state.username === null) as T;
      else if (expression.includes('titles:'))
        return {
          titles: state.submissionsMismatch ? ['Wrong'] : [],
          versions: 0,
          empty: true,
        } as T;
      else if (expression.endsWith('.click()')) {
        if (!state.ratingFails) state.stars = config.rating.stars;
      } else if (expression.includes('.review-list .review-row')) return 0 as T;
      else throw new Error(`Unexpected browser expression: ${expression}`);
      return undefined as T;
    },
  });
  const io: SignedInIO = {
    browser: page(false),
    reviewer: page(true),
    gate: vi.fn().mockResolvedValue(undefined),
    evidence: (value) => evidence.push(value),
  };
  return { config, state, io, calls, evidence };
}

it(
  'defaults to a network-free dry run without opening the config or browser',
  { timeout: 30000 },
  () => {
    const result = execFileSync(
      process.execPath,
      ['--import', 'tsx', '../scripts/signed-in-smoke.ts', '--config', '/does/not/exist'],
      { encoding: 'utf8' },
    );
    expect(result).toContain('DRY RUN — no network requests');
    expect(result).toContain('Google web sign-in');
    expect(result).toContain('conductor approval');
  },
);

it('rejects malformed execute arguments before touching browsers', () => {
  expect(() =>
    execFileSync(
      process.execPath,
      ['--import', 'tsx', '../scripts/signed-in-smoke.ts', '--execute'],
      { stdio: 'pipe' },
    ),
  ).toThrow();
});

it('claims through the UI, verifies persistence, presigns only, rates and reads the admin queue', async () => {
  const f = fixture();
  await runSignedInSmoke(f.config, f.io);
  expect(f.state.username).toBe('smoke_test');
  expect(f.state.stars).toBe(4);
  expect(f.io.gate).toHaveBeenCalledTimes(5);
  expect(f.calls.filter((c) => c.body)).toEqual([
    { path: '/api/uploads/presign', body: { bytes: 1 }, reviewer: false },
  ]);
  expect(f.calls).toContainEqual({ path: '/api/admin/review', body: undefined, reviewer: true });
  expect(f.evidence).toContainEqual({ step: 'username-claim', outcome: 'claimed' });
  expect(f.evidence.at(-1)).toEqual({ step: 'complete', ratingMode: 'eligible' });
  const serialized = JSON.stringify(f.evidence);
  for (const secret of ['private-policy', 'private-signature', '@example.com', 'upload_id'])
    expect(serialized).not.toContain(secret);
});

it('records first-claim, rating-write and admin coverage gaps instead of claiming full success', async () => {
  const f = fixture();
  f.state.username = f.config.username;
  f.state.canRate = false;
  f.state.reviewerRole = 'reviewer';
  f.config.rating.expected = 'ineligible';
  await runSignedInSmoke(f.config, f.io);
  expect(f.evidence.filter((e) => e.limitation)).toHaveLength(3);
  expect(f.calls).toContainEqual({
    path: '/api/engagement/rate',
    body: { template_id: 'example', stars: 4 },
    reviewer: false,
  });
  expect(f.calls).toContainEqual({ path: '/api/review', body: undefined, reviewer: true });
  expect(f.io.gate).not.toHaveBeenCalledWith(expect.anything(), 'RATE 4');
});

it.each([
  ['wrong signed-in account', { email: 'wrong@example.com' }, 'Wrong test Google account'],
  ['privileged test account', { testRole: 'admin' }, 'ordinary user'],
  ['expired session', { sessionStatus: 401 }, 'HTTP 401'],
  ['claim failure including the prior IAM 500', { claimFails: true }, 'Username claim failed'],
  ['claim not durable', { accountUsernameStale: true }, 'Username did not persist'],
  ['submissions mismatch', { submissionsMismatch: true }, 'Rendered submissions'],
  ['presign failure', { presignFails: true }, 'HTTP 500'],
  ['unexpected rating eligibility', { canRate: false }, 'Rating eligibility differs'],
  ['rating not durable', { ratingFails: true }, 'Rating did not persist'],
  ['missing reviewer role', { reviewerRole: 'user' }, 'no reviewer/admin role'],
] as const)('stops on %s without claiming completion', async (_label, overrides, message) => {
  const f = fixture();
  Object.assign(f.state, overrides);
  await expect(runSignedInSmoke(f.config, f.io)).rejects.toThrow(message);
  expect(f.evidence.some((e) => e.step === 'complete')).toBe(false);
  expect(f.calls.some((c) => c.path.includes('/decision'))).toBe(false);
  if (
    ['email', 'testRole', 'sessionStatus', 'claimFails', 'accountUsernameStale'].some(
      (k) => k in overrides,
    )
  )
    expect(f.calls.some((c) => c.body)).toBe(false);
});

it.each(['SIGNED IN', 'CLAIM smoke_test', 'PRESIGN', 'RATE 4'])(
  'honors the %s human gate',
  async (gate) => {
    const f = fixture();
    f.io.gate = vi.fn((_message, confirmation) =>
      confirmation === gate ? Promise.reject(new Error('Operator stopped')) : Promise.resolve(),
    );
    await expect(runSignedInSmoke(f.config, f.io)).rejects.toThrow('Operator stopped');
    expect(f.evidence.some((e) => e.step === 'complete')).toBe(false);
    if (gate !== 'RATE 4') expect(f.calls.some((c) => c.body)).toBe(false);
    expect(f.state.stars).toBeNull();
  },
);

it('refuses changed usernames and unsafe configuration before mutations', async () => {
  const f = fixture();
  f.state.username = 'someone_else';
  await expect(runSignedInSmoke(f.config, f.io)).rejects.toThrow('different permanent username');
  expect(f.calls.some((c) => c.body)).toBe(false);
  for (const patch of [
    { origin: 'http://ohhana.ai' },
    { browser: 'http://remote.example:9222' },
    { reviewerBrowser: f.config.browser },
    { username: 'bad--name' },
    { rating: { ...f.config.rating, stars: 6 } },
    { rating: { ...f.config.rating, slug: '../account' } },
    { reviewerEmail: f.config.testEmail },
  ])
    expect(() => validateConfig({ ...f.config, ...patch })).toThrow();
});

it('the browser fetch refuses a wrong origin before issuing a request', async () => {
  const fetch = vi.fn();
  const browser = fixture().io.browser;
  browser.evaluate = <T>(expression: string): Promise<T> =>
    runInNewContext(expression, {
      location: { origin: 'https://other.example' },
      fetch,
    }) as Promise<T>;
  await expect(browserApi(browser, 'https://ohhana.ai', '/api/account')).rejects.toThrow(
    'Wrong origin',
  );
  expect(fetch).not.toHaveBeenCalled();
});
