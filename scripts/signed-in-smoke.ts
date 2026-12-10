import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { connectBrowser, loopbackEndpoint, type SmokeBrowser } from './smoke-browser';

type Json = Record<string, unknown>;
export interface SignedInConfig {
  origin: string;
  browser: string;
  reviewerBrowser: string;
  testEmail: string;
  reviewerEmail: string;
  username: string;
  rating: { slug: string; stars: number; expected: 'eligible' | 'ineligible' };
  evidenceFile: string;
}
export interface SignedInIO {
  browser: SmokeBrowser;
  reviewer: SmokeBrowser;
  gate(this: void, message: string, confirmation: string): Promise<void>;
  evidence(value: Json): void;
}
export const SIGNED_IN_STEPS = [
  'Google web sign-in; verify cookie session and expected test account',
  'Claim username through the page if unclaimed; verify persistence after reload',
  'Read /submissions and compare rendered rows with the owner API',
  'Request upload presign only (no S3 upload, draft, submission or publication)',
  'Check rating eligibility; click a star and verify persistence, or verify the age/owner denial',
  'Verify ordinary-user admin denial; sign in as Yash and read the role-appropriate review queue',
];

export function validateConfig(config: SignedInConfig) {
  if (new URL(config.origin).origin !== config.origin || !config.origin.startsWith('https://'))
    throw new Error('HTTPS origin required');
  loopbackEndpoint(config.browser);
  loopbackEndpoint(config.reviewerBrowser);
  if (config.browser === config.reviewerBrowser)
    throw new Error('Use separate isolated browser profiles and ports for test and reviewer');
  if (
    !config.testEmail ||
    !config.reviewerEmail ||
    config.testEmail.toLowerCase() === config.reviewerEmail.toLowerCase() ||
    !config.evidenceFile ||
    !/^[a-z][a-z0-9_-]{1,28}[a-z0-9]$/.test(config.username) ||
    /[_-]{2}/.test(config.username) ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(config.rating?.slug) ||
    !Number.isInteger(config.rating.stars) ||
    config.rating.stars < 1 ||
    config.rating.stars > 5 ||
    !['eligible', 'ineligible'].includes(config.rating.expected)
  )
    throw new Error('Invalid signed-in smoke configuration; see scripts/signed-in-smoke.md');
}

export async function browserApi<T>(
  browser: SmokeBrowser,
  origin: string,
  path: string,
  body?: Json,
  expectedStatus = 200,
): Promise<T> {
  const result = await browser.evaluate<{ status: number; body: T; code?: string }>(`(async () => {
    if (location.origin !== ${JSON.stringify(origin)}) throw new Error('Wrong origin');
    const response = await fetch(${JSON.stringify(path)}, {
      credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(30000),
      ${body === undefined ? '' : `method: 'POST', headers: {'Content-Type': 'application/json'}, body: ${JSON.stringify(JSON.stringify(body))},`}
    });
    const body = await response.json();
    return {status: response.status, body, code: body.error};
  })()`);
  if (result.status !== expectedStatus)
    throw new Error(`HTTP ${result.status} at ${path}; expected ${expectedStatus}`);
  return result.body;
}

export async function runSignedInSmoke(config: SignedInConfig, io: SignedInIO) {
  validateConfig(config);
  const { browser, reviewer } = io;
  const api = <T>(path: string, body?: Json, status?: number) =>
    browserApi<T>(browser, config.origin, path, body, status);
  const record = (step: string, details: Json = {}) => io.evidence({ step, ...details });
  const signIn = async (page: SmokeBrowser, email: string, label: string) => {
    await page.goto('/api/auth/login?return_to=%2Faccount');
    await io.gate(`Complete Google sign-in in the ${label} browser as ${email}.`, 'SIGNED IN');
    await page.wait(
      `location.origin === ${JSON.stringify(config.origin)} && location.pathname === '/account' && document.readyState === 'complete'`,
      `${label} sign-in return`,
    );
    const session = await browserApi<{ user: { email: string; role: string } }>(
      page,
      config.origin,
      '/api/auth/session',
    );
    if (session.user.email.toLowerCase() !== email.toLowerCase())
      throw new Error(`Wrong ${label} Google account; stop before mutations`);
    return session.user;
  };
  const user = await signIn(browser, config.testEmail, 'test');
  if (user.role !== 'user') throw new Error('Test account must have the ordinary user role');
  record('session', { role: user.role, authentication: 'browser cookie' });
  type Account = { user: { username: string | null; public_creator_id: string; role: string } };
  let account = await api<Account>('/api/account');
  if (account.user.username === null) {
    await browser.wait(`!!document.querySelector('#claim-username')`, 'username form');
    await io.gate(
      `Permanently claim @${config.username} for the test account.`,
      `CLAIM ${config.username}`,
    );
    await browser.evaluate(`(() => {
      document.querySelector('#username').value = ${JSON.stringify(config.username)};
      document.querySelector('#claim-username').requestSubmit();
    })()`);
    await browser.wait(
      `!document.querySelector('#claim-username') || !!document.querySelector('#username-error:not([hidden])')`,
      'username claim response',
    );
    if (await browser.evaluate<boolean>(`!!document.querySelector('#claim-username')`))
      throw new Error('Username claim failed; inspect the inline error in the test browser');
    record('username-claim', { outcome: 'claimed' });
  } else {
    if (account.user.username !== config.username)
      throw new Error('Test account already has a different permanent username');
    record('username-claim', {
      outcome: 'already-claimed',
      limitation: 'First claim not exercised',
    });
  }
  await browser.goto('/account');
  account = await api<Account>('/api/account');
  if (account.user.username !== config.username) throw new Error('Username did not persist');
  await browser.wait(
    `!!document.querySelector('#product-content a[href="/@${config.username}"]')`,
    'account username after reload',
  );
  record('username-persistence');
  await browser.goto('/submissions');
  const submissions = await api<{ templates: { title: string; versions: unknown[] }[] }>(
    '/api/my/templates',
  );
  if (!Array.isArray(submissions.templates)) throw new Error('Invalid submissions response');
  await browser.wait(`!!document.querySelector('.account-templates')`, 'submissions list');
  const rendered = await browser.evaluate<{
    titles: string[];
    versions: number;
    empty: boolean;
  }>(`({
    titles: [...document.querySelectorAll('.account-templates .template-row h2')].map(e => e.textContent),
    versions: document.querySelectorAll('.account-templates .version-row').length,
    empty: document.querySelector('.account-templates').textContent.includes('No submissions yet.')
  })`);
  if (
    JSON.stringify(rendered.titles) !== JSON.stringify(submissions.templates.map((t) => t.title)) ||
    rendered.versions !== submissions.templates.reduce((n, t) => n + t.versions.length, 0) ||
    (submissions.templates.length === 0 && !rendered.empty)
  )
    throw new Error('Rendered submissions do not match owner API');
  record('submissions', { count: rendered.titles.length, versions: rendered.versions });
  await api('/api/admin/review', undefined, 403);
  await browser.goto('/admin');
  await browser.wait(
    `document.querySelector('#product-content')?.textContent === 'Not authorized.'`,
    'ordinary-user admin denial',
  );
  record('admin-denied-for-user');
  await io.gate(
    'Create one expiring upload reservation; it consumes upload quota. No bytes are uploaded.',
    'PRESIGN',
  );
  const upload = await api<{
    upload_id: string;
    url: string;
    fields: Record<string, string>;
    expires_in: number;
  }>('/api/uploads/presign', { bytes: 1 });
  if (
    !/^[a-f0-9]{32}$/.test(upload.upload_id) ||
    upload.url !== 'https://muse-recipes-assets-prod.s3.us-west-1.amazonaws.com/' ||
    upload.fields?.key !== `drafts/${account.user.public_creator_id}/${upload.upload_id}.mrec` ||
    upload.fields['Content-Type'] !== 'application/zip' ||
    !upload.fields.Policy ||
    !upload.fields['X-Amz-Signature'] ||
    upload.expires_in !== 900
  )
    throw new Error('Invalid private upload presign contract');
  record('upload-presign', { expiresIn: upload.expires_in, uploaded: false });
  const ratingPath = `/api/engagement/rating/${config.rating.slug}`;
  const rating = await api<{ can_rate: boolean; reason: string | null; stars: number | null }>(
    ratingPath,
  );
  if (rating.can_rate !== (config.rating.expected === 'eligible'))
    throw new Error(
      'Rating eligibility differs from config; inspect account age and template owner',
    );
  const ratingTemplate = await api<{ short_id: string }>(
    `/api/templates/${config.rating.slug}/preview`,
  );
  const ratingUrl = `/s/${ratingTemplate.short_id}`;
  await browser.goto(ratingUrl);
  if (rating.can_rate) {
    const selector = `[data-stars="${config.rating.stars}"]`;
    await browser.wait(
      `!!document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled && !document.querySelector('.rating-buttons').hidden`,
      'enabled rating control',
    );
    await io.gate(
      `Save a real ${config.rating.stars}-star rating on ${config.rating.slug}; the rating persists.`,
      `RATE ${config.rating.stars}`,
    );
    await browser.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    await browser.wait(
      `document.querySelector('#rating-status')?.textContent.startsWith('Saved ${config.rating.stars} stars')`,
      'rating saved',
    );
    const saved = await api<{ stars: number }>(ratingPath);
    if (saved.stars !== config.rating.stars) throw new Error('Rating did not persist');
    await browser.goto(ratingUrl);
    await browser.wait(
      `document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-pressed') === 'true'`,
      'rating after reload',
    );
    record('rating', { outcome: 'saved', stars: saved.stars });
  } else {
    if (!rating.reason) throw new Error('Ineligible rating missing reason');
    await browser.wait(
      `document.querySelector('.rating-buttons')?.hidden === true && document.querySelector('#rating-status')?.textContent === ${JSON.stringify(rating.reason)}`,
      'rating eligibility message',
    );
    const denied = await api<{ error: string }>(
      '/api/engagement/rate',
      { template_id: config.rating.slug, stars: config.rating.stars },
      403,
    );
    if (denied.error !== 'rating_ineligible') throw new Error('Unexpected rating denial');
    record('rating', {
      outcome: 'ineligible',
      limitation: 'Successful rating write not exercised',
    });
  }
  const reviewerUser = await signIn(reviewer, config.reviewerEmail, 'Yash/reviewer');
  if (!['admin', 'reviewer'].includes(reviewerUser.role))
    throw new Error(
      'Reviewer has no reviewer/admin role. Conductor must authorize any role change.',
    );
  const admin = reviewerUser.role === 'admin';
  const queuePath = admin ? '/api/admin/review' : '/api/review';
  if (!admin) await browserApi(reviewer, config.origin, '/api/admin/review', undefined, 403);
  const queue = await browserApi<{ items: unknown[] }>(reviewer, config.origin, queuePath);
  if (!Array.isArray(queue.items)) throw new Error('Invalid review queue');
  const reviewerAccount = await browserApi<Account>(reviewer, config.origin, '/api/account');
  if (!reviewerAccount.user.username)
    throw new Error('Reviewer must claim their own username before review UI can load');
  await reviewer.goto(admin ? '/admin' : '/review');
  await reviewer.wait(`!!document.querySelector('.review-list')`, 'review queue page');
  const count = await reviewer.evaluate<number>(
    `document.querySelectorAll('.review-list .review-row').length`,
  );
  if (count !== queue.items.length) throw new Error('Review queue UI differs from API');
  record('review-queue', {
    role: reviewerUser.role,
    path: queuePath,
    count,
    ...(admin
      ? {}
      : { limitation: 'Admin queue success requires admin role; reviewer denial verified' }),
  });
  record('complete', { ratingMode: config.rating.expected });
}

async function main() {
  const args = process.argv.slice(2);
  if (!args.includes('--execute')) {
    console.log(
      `DRY RUN — no network requests, credentials or mutations.\n${SIGNED_IN_STEPS.map((s, i) => `${i + 1}. ${s}`).join('\n')}\nAfter conductor approval: node --import tsx scripts/signed-in-smoke.ts --execute --config /private/signed-in-smoke.json\nSetup and limitations: scripts/signed-in-smoke.md`,
    );
    return;
  }
  if (args.length !== 3 || args[0] !== '--execute' || args[1] !== '--config' || !args[2])
    throw new Error('Usage: --execute --config /private/signed-in-smoke.json');
  const config = JSON.parse(readFileSync(args[2], 'utf8')) as SignedInConfig;
  validateConfig(config);
  const input = createInterface({ input: stdin, output: stdout });
  const gate = async (message: string, confirmation: string) => {
    console.log(message);
    if ((await input.question(`Type ${confirmation}: `)) !== confirmation)
      throw new Error('Operator stopped smoke');
  };
  let browser: SmokeBrowser | undefined, reviewer: SmokeBrowser | undefined;
  const evidence: Json[] = [];
  try {
    await gate(
      `Conductor approval is required. This smoke makes persistent username/rating changes at ${config.origin} and an expiring upload reservation.`,
      `RUN ${config.origin}`,
    );
    writeFileSync(config.evidenceFile, '[]\n', { flag: 'wx', mode: 0o600 });
    const save = (value: Json) => {
      evidence.push({ at: new Date().toISOString(), ...value });
      writeFileSync(config.evidenceFile, JSON.stringify(evidence, null, 2), { mode: 0o600 });
    };
    try {
      browser = await connectBrowser(config.browser, config.origin);
      reviewer = await connectBrowser(config.reviewerBrowser, config.origin);
      await runSignedInSmoke(config, { browser, reviewer, gate, evidence: save });
      console.log(
        'Smoke completed. Check evidence for skipped first-claim, rating or admin coverage.',
      );
    } catch (error) {
      save({ step: 'failed', message: error instanceof Error ? error.message : 'Smoke failed' });
      throw error;
    }
  } finally {
    await browser?.close().catch(() => undefined);
    await reviewer?.close().catch(() => undefined);
    input.close();
  }
}
if (process.argv[1]?.endsWith('signed-in-smoke.ts'))
  void main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Signed-in smoke failed');
    process.exitCode = 1;
  });
