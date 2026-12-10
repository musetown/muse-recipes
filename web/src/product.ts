import { escape as e } from '../site/render';
import { submissionsList, type Template, type Version, type Feedback } from './submissions';
interface Finding {
  rule: string;
  message: string;
  severity: string;
}
interface Account {
  user: {
    name: string;
    email: string;
    role: string;
    public_creator_id: string;
    username?: string | null;
  };
  templates: Template[];
}
interface Review {
  slug: string;
  version: string;
  title: string;
  status: string;
}
interface Inspection {
  slug: string;
  version: string;
  files: Record<string, string>;
  screenshots: { url: string; alt: string }[];
  bundle_url: string;
  validation: { status: string; findings: Finding[] };
}
const root = document.querySelector<HTMLElement>('[data-product]');
const reviewApi = root?.dataset.product === 'admin' ? '/api/admin/review' : '/api/review';
const content = document.getElementById('product-content');
const status = document.getElementById('product-status');
const say = (message: string) => {
  if (status) status.textContent = message;
};
class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly requestId?: string,
  ) {
    super(message);
  }
}
export async function api<T>(path: string, body?: unknown, refresh = true): Promise<T> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...(body === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
  });
  if (response.status === 401 && refresh) {
    const renewed = await fetch('/api/auth/refresh', {
      method: 'POST',
      credentials: 'same-origin',
    });
    if (renewed.ok) return api(path, body, false);
  }
  if (response.status === 204) return undefined as T;
  const result = (await response.json().catch(() => ({}))) as {
    message?: string;
    error?: string;
    requestId?: string;
    findings?: Finding[];
  };
  if (!response.ok)
    throw new RequestError(
      result.findings?.map((f) => `${f.rule}: ${f.message}`).join('\n') ||
        result.message ||
        result.error ||
        'Please try again.',
      response.status,
      result.error,
      result.requestId ?? response.headers.get('x-request-id') ?? undefined,
    );
  return result as T;
}
const findings = (validation?: Version['validation']) =>
  validation
    ? `<div class="validation"><strong>Validation: ${e(validation.status)}</strong>${validation.findings.length ? `<ul>${validation.findings.map((f) => `<li>${e(f.rule)} · ${e(f.message)}</li>`).join('')}</ul>` : '<p>All automated checks passed. Human review is next.</p>'}</div>`
    : '';
const button = (label: string, id: string, secondary = false) =>
  `<button type="button" id="${id}" class="button ${secondary ? 'secondary' : ''}">${label}</button>`;
function listen(
  element: HTMLElement | null,
  event: string,
  handler: (event: Event) => Promise<void>,
) {
  element?.addEventListener(event, (e) => {
    void handler(e);
  });
}
function act(id: string, action: () => Promise<void> | void) {
  listen(document.getElementById(id), 'click', async (event) => {
    const target = event.currentTarget as HTMLButtonElement;
    target.disabled = true;
    try {
      await action();
    } catch (error) {
      say(error instanceof Error ? error.message : 'Please try again.');
    } finally {
      target.disabled = false;
    }
  });
}
function upload(account: Account) {
  content!.innerHTML = `<div class="workspace-columns"><section><h2>Upload a Template</h2><p>Upload a <code>.mrec</code> bundle made with the Muse template skill. We’ll check the structure, screenshots, and privacy before you send it for review.</p><form id="upload-form"><label for="template-choice">Template</label><select id="template-choice"><option value="">New template</option>${account.templates
    .filter((t) => !t.locked)
    .map((t) => `<option value="${e(t.slug)}">Update ${e(t.title)}</option>`)
    .join(
      '',
    )}</select><label class="file-drop" for="bundle"><strong>Choose your template bundle</strong><span>.mrec · up to 25 MB</span><input id="bundle" type="file" accept=".mrec,.zip,application/zip" required /></label><label class="check-row"><input type="checkbox" required /> I’ve removed personal data from the template, screenshots, and examples.</label><button class="button" type="submit">Check & save draft</button></form><div id="upload-result" aria-live="polite"></div></section><aside class="workspace-note"><h2>Before you share</h2><ol><li>Make the Space start empty.</li><li>Add a few useful customization questions.</li><li>Include real, anonymous screenshots.</li><li>Record a fresh-paste build check.</li></ol><p>Nothing goes public until a reviewer approves it. You can follow progress in <a href="/submissions">your submissions</a>.</p><details><summary>Your creator ID</summary><p>Use this in <code>author.muse_account_id</code> when preparing your bundle.</p><code class="break-all">${e(account.user.public_creator_id)}</code></details><a href="/start">Connect Muse to prepare a template ↗</a></aside></div>`;
  const choice = document.getElementById('template-choice') as HTMLSelectElement;
  choice.value = new URLSearchParams(location.search).get('template') ?? '';
  listen(document.getElementById('upload-form'), 'submit', async (event) => {
    event.preventDefault();
    const submit = (event.target as HTMLFormElement).querySelector('button')!;
    submit.disabled = true;
    try {
      const file = (document.getElementById('bundle') as HTMLInputElement).files?.[0];
      if (!file || file.size > 25 * 1024 * 1024)
        throw new Error('Choose a .mrec file up to 25 MB.');
      say('Uploading your bundle…');
      const ticket = await api<{ upload_id: string; url: string; fields: Record<string, string> }>(
        '/api/uploads/presign',
        { bytes: file.size },
      );
      const form = new FormData();
      for (const [key, value] of Object.entries(ticket.fields)) form.append(key, value);
      form.append('file', file);
      const uploaded = await fetch(ticket.url, { method: 'POST', body: form });
      if (!uploaded.ok) throw new Error('The upload did not finish. Please choose the file again.');
      say('Checking your template…');
      const saved = await api<{ slug: string; version: string; validation: Version['validation'] }>(
        '/api/uploads/complete',
        { upload_id: ticket.upload_id, ...(choice.value ? { template_id: choice.value } : {}) },
      );
      document.getElementById('upload-result')!.innerHTML =
        `<h2>Saved as a private draft.</h2>${findings(saved.validation)}${button('Send for review', 'submit-review')} <a href="/submissions">View submissions</a>`;
      act('submit-review', async () => {
        await api('/api/my/templates/submit', { template_id: saved.slug, version: saved.version });
        document.getElementById('submit-review')!.remove();
        say('Sent for review. Feedback is available in Submissions.');
      });
      say('Your draft is ready. It is visible only to you until you submit it to the reviewer.');
    } catch (error) {
      say(error instanceof Error ? error.message : 'Upload failed. Please try again.');
    } finally {
      submit.disabled = false;
    }
  });
}
/** What to tell someone whose claim failed: the rule they hit, or a reference for a server fault. */
export function claimError(error: unknown): string {
  if (!(error instanceof RequestError))
    return 'Could not reach ohhana.ai. Check your connection and try again.';
  if (error.code === 'username_taken')
    return 'That username is taken, or this account already has one. Try another name.';
  if (error.code === 'username_reserved' || error.code === 'username_invalid') return error.message;
  if (error.status === 401)
    return 'Your session has ended. Sign in again, then claim your username.';
  if (error.status === 429) return 'Too many attempts. Wait a minute and try again.';
  return `Something went wrong on our side and your username was not claimed. Try again in a minute.${
    error.requestId ? ` If it keeps happening, report reference ${error.requestId}.` : ''
  }`;
}
function claimUsername() {
  content!.innerHTML = `<form id="claim-username" class="workspace-form" novalidate><h2>Choose your username</h2><p class="form-lede">Your username appears on your templates and public profile. It cannot be changed.</p><label for="username">Username</label><input id="username" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required minlength="3" maxlength="30" pattern="[a-z][a-z0-9_\\-]{1,28}[a-z0-9]" aria-describedby="username-help username-error" /><p id="username-help" class="field-help">Use 3–30 lowercase letters, numbers, underscores or hyphens. Start with a letter, end with a letter or number, and do not repeat separators. Reserved names are unavailable.</p><p id="username-error" class="form-error" role="alert" hidden></p><button type="submit" class="button">Claim username</button></form>`;
  const form = document.getElementById('claim-username') as HTMLFormElement;
  const input = document.getElementById('username') as HTMLInputElement;
  const message = document.getElementById('username-error')!;
  const show = (text: string) => {
    message.textContent = text;
    message.hidden = !text;
    input.setAttribute('aria-invalid', String(!!text));
  };
  input.addEventListener('input', () => show(''));
  listen(form, 'submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    input.value = input.value.trim();
    if (!input.checkValidity()) {
      show(
        input.value
          ? 'That username doesn’t fit the rules above.'
          : 'Enter a username to claim it.',
      );
      input.focus();
      return;
    }
    show('');
    submit.disabled = true;
    say('Claiming username…');
    try {
      await api('/api/account/username', { username: input.value });
      await start();
    } catch (error) {
      say('');
      show(claimError(error));
      submit.disabled = false;
      input.focus();
    }
  });
}
function accountPage(account: Account) {
  content!.innerHTML = `<div class="account-intro"><div><h2>${e(account.user.name)}</h2><p>${e(account.user.email)}</p></div><div class="actions"><a class="button" href="/submissions">Your Submissions</a><a class="button secondary" href="/upload">Upload a template</a>${account.user.role === 'admin' ? '<a class="button secondary" href="/admin">Admin</a>' : account.user.role === 'reviewer' ? '<a class="button secondary" href="/review">Review queue</a>' : ''}</div></div><section class="account-data"><h2>Account Data</h2><p>Export your profile, all template versions, review feedback, ratings, and installs as JSON.</p>${button('Export my data', 'export', true)}<p id="export-result" role="status"></p><details class="delete-account"><summary>Delete account</summary><p>Your account is deactivated immediately. Personal data is erased after a 30-day grace period. Published templates become “Former creator”; those with fewer than 10 installs and no ratings are unpublished. Your ratings are removed and totals recalculated.</p><label for="delete-confirm">Type DELETE to confirm</label><input id="delete-confirm" autocomplete="off" />${button('Delete my account', 'delete', true)}</details></section><p><a href="/api/auth/logout" id="logout">Sign out</a></p>`;
  if (account.user.username) {
    const identity = content!.querySelector('.account-intro > div')!;
    identity.insertAdjacentHTML(
      'beforeend',
      `<p><a href="/@${encodeURIComponent(account.user.username)}">@${e(account.user.username)}</a></p>`,
    );
  }
  act('export', async () => {
    const result = await api<{ download_url: string }>('/api/account/export');
    const link = document.createElement('a');
    link.href = result.download_url;
    link.textContent = 'Download your JSON export';
    link.download = 'ohhana-account.json';
    document.getElementById('export-result')!.replaceChildren(link);
    say('Your export is ready. The download link expires in 15 minutes.');
  });
  act('delete', async () => {
    const confirm = (document.getElementById('delete-confirm') as HTMLInputElement).value;
    if (confirm !== 'DELETE') throw new Error('Type DELETE to confirm.');
    const result = await api<{ purge_at: string }>('/api/account/delete', { confirm });
    content!.innerHTML = `<section class="empty-account"><h2>Your account is deactivated.</h2><p>Personal data will be erased after ${e(new Date(result.purge_at).toLocaleDateString())}.</p><a href="/browse">Back to templates</a></section>`;
    say('Account deletion scheduled.');
  });
  listen(document.getElementById('logout'), 'click', async (event) => {
    event.preventDefault();
    try {
      await api('/api/auth/logout', {});
      location.assign('/account');
    } catch {
      say('Sign-out failed. Try again.');
    }
  });
}
async function submissionsPage() {
  const { templates } = await api<{ templates: Template[] }>('/api/my/templates');
  content!.innerHTML = submissionsList(templates);
  templates.forEach((t, i) =>
    t.versions.forEach((v, j) => {
      act(`submit-${i}-${j}`, async () => {
        await api('/api/my/templates/submit', { template_id: t.slug, version: v.version });
        await start();
        say('Sent for review.');
      });
      act(`inspect-${i}-${j}`, async () => {
        const detail = await api<Inspection>(`/api/my/templates/${t.slug}/${v.version}`);
        showInspection(detail, false);
      });
    }),
  );
}
interface ReportEntry {
  id: string;
  reporter_id?: string;
  template_id: string | null;
  message: string;
  status: string;
  response: string | null;
}
async function reportPage() {
  const { reports } = await api<{ reports: ReportEntry[] }>('/api/reports');
  const template = new URLSearchParams(location.search).get('template') ?? '';
  content!.innerHTML = `<form id="report-form"><label for="report-template">Template identifier (optional)</label><input id="report-template" maxlength="64" value="${e(template)}" /><label for="report-message">Issue and supporting details</label><textarea id="report-message" required maxlength="2000" rows="5" aria-describedby="report-help"></textarea><p class="micro" id="report-help">For rights complaints, identify the work and your authority to act. Do not include passwords, tokens, or unnecessary personal information. Reports are private to you and administrators.</p><button class="button" type="submit">Send report</button></form><section class="detail-section"><h2>Your Reports</h2>${reports.length ? reports.map((r) => `<article class="template-row"><p>${e(r.template_id ?? 'Account or service issue')} · ${e(r.status)}</p><p>${e(r.message)}</p>${r.response ? `<p>Admin response: ${e(r.response)}</p>` : ''}</article>`).join('') : '<p>No reports yet.</p>'}</section>`;
  listen(document.getElementById('report-form'), 'submit', async (event) => {
    event.preventDefault();
    const submit = content!.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    submit.disabled = true;
    try {
      const template = (
        document.getElementById('report-template') as HTMLInputElement
      ).value.trim();
      await api('/api/reports', {
        ...(template ? { template_id: template } : {}),
        message: (document.getElementById('report-message') as HTMLTextAreaElement).value,
      });
      await reportPage();
      say('Report sent. An administrator will review it.');
    } catch (error) {
      say(error instanceof Error ? error.message : 'Could not send the report. Try again.');
      submit.disabled = false;
    }
  });
}
async function adminReports() {
  const { reports } = await api<{ reports: ReportEntry[] }>('/api/admin/reports');
  const section = document.createElement('section');
  section.className = 'detail-section';
  section.innerHTML = `<h2>Reports</h2>${reports.length ? reports.map((r, i) => `<article class="template-row"><h3>${r.template_id ? `<a href="/recipe/${encodeURIComponent(r.template_id)}">${e(r.template_id)}</a>` : 'Account or service issue'}</h3><p>${e(r.message)}</p><label for="report-response-${i}">Response to reporter</label><textarea id="report-response-${i}" maxlength="2000" rows="3"></textarea><p class="micro">Use Published Templates below to unpublish content when needed.</p>${button('Resolve report', `resolve-report-${i}`, true)}</article>`).join('') : '<p>No open reports.</p>'}`;
  content!.append(section);
  reports.forEach((r, i) =>
    act(`resolve-report-${i}`, async () => {
      const response = (
        document.getElementById(`report-response-${i}`) as HTMLTextAreaElement
      ).value.trim();
      if (!response) throw new Error('Enter a response to the reporter.');
      await api('/api/admin/reports/resolve', {
        reporter_id: r.reporter_id,
        report_id: r.id,
        response,
      });
      await reviewPage();
      say('Report resolved. The response is available to the reporter.');
    }),
  );
}
const labels: Record<string, string> = {
  coherent: 'The template is coherent and useful',
  starts_empty: 'The Space starts empty, with no personal data',
  customization: 'Customization questions make sense',
  consistent: 'Prompt, spec, and recipe agree',
  screenshots: 'Screenshots match a real fresh-paste build',
  safe_original: 'Content is safe and original',
  category_tags: 'Category and tags fit',
};
async function reviewPage() {
  const queue = await api<{
    items: Review[];
    checklist: string[];
    rating_flags?: { slug: string; title: string; rating_count: number }[];
  }>(reviewApi);
  content!.innerHTML = `<div class="section-title"><h2>Review queue</h2><span class="micro">${queue.items.length} pending</span></div><p class="micro">Submitted templates are private to their creator and reviewers.</p><div class="review-list">${queue.items.length ? queue.items.map((r, i) => `<article class="review-row"><div><h3>${e(r.title)}</h3><p class="micro">v${e(r.version)} · ${e(r.status === 'publishing' ? 'Approval needs finishing' : 'Awaiting review')}</p></div>${button('Review template →', `review-${i}`, true)}</article>`).join('') : '<div class="empty-account"><p>No submissions awaiting review.</p></div>'}</div>`;
  if (queue.rating_flags?.length)
    content!.insertAdjacentHTML(
      'beforeend',
      `<section class="detail-section"><h2>Flagged ratings</h2><p class="micro">Unusual rating activity flagged for human review.</p>${queue.rating_flags.map((r) => `<p><a href="/recipe/${e(r.slug)}">${e(r.title)}</a> · ${r.rating_count} ratings</p>`).join('')}</section>`,
    );
  queue.items.forEach((r, i) =>
    act(`review-${i}`, async () => {
      const detail = await api<Inspection>(`${reviewApi}/${r.slug}/${r.version}`);
      showInspection(detail, true);
    }),
  );
  if (root!.dataset.product === 'admin') {
    await adminReports();
    await publishedTemplates();
  }
}
async function publishedTemplates() {
  interface Published {
    slug: string;
    title: string;
    version: string;
  }
  const templates: Published[] = [];
  let cursor: string | null = null;
  const seen = new Set<string>();
  do {
    const page: { templates: Published[]; next_cursor: string | null } = await api(
      `/api/admin/templates${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
    );
    templates.push(...page.templates);
    cursor = page.next_cursor;
    if (cursor && (seen.has(cursor) || templates.length >= 2000))
      throw new Error('Could not load all published templates.');
    if (cursor) seen.add(cursor);
  } while (cursor);
  const section = document.createElement('section');
  section.className = 'detail-section';
  section.innerHTML = `<h2>Published Templates</h2>${templates.length ? templates.map((t, i) => `<article class="template-row"><h3><a href="/recipe/${encodeURIComponent(t.slug)}">${e(t.title)}</a></h3><p class="micro">v${e(t.version)}</p><details><summary>Takedown</summary><label for="takedown-reason-${i}">Reason for unpublishing</label><textarea id="takedown-reason-${i}" maxlength="2000" rows="3"></textarea><p class="micro">Removes the template from the catalog and stops new downloads. The creator will see this reason.</p>${button('Unpublish template', `takedown-${i}`, true)}</details></article>`).join('') : '<p>No published templates.</p>'}`;
  content!.append(section);
  templates.forEach((t, i) =>
    act(`takedown-${i}`, async () => {
      const reason = (
        document.getElementById(`takedown-reason-${i}`) as HTMLTextAreaElement
      ).value.trim();
      if (!reason) throw new Error('Enter a reason for unpublishing.');
      await api('/api/admin/takedown', { template_id: t.slug, reason });
      await reviewPage();
      say('Template unpublished. The reason is available to the creator in Submissions.');
    }),
  );
}
function showInspection(detail: Inspection, reviewing: boolean) {
  const panel = document.createElement('section');
  panel.className = 'inspection';
  document.querySelector('.inspection')?.remove();
  panel.innerHTML = `<div class="section-title"><h2>${e(detail.slug)} · v${e(detail.version)}</h2>${button('Close', 'close-inspection', true)}</div><a href="${e(detail.bundle_url)}">Download bundle ↗</a><div class="review-shots">${detail.screenshots.map((s) => `<img src="${e(s.url)}" alt="${e(s.alt)}" />`).join('')}</div>${findings(detail.validation)}<label for="inspect-file">Read a file</label><select id="inspect-file">${Object.keys(
    detail.files,
  )
    .map((f) => `<option>${e(f)}</option>`)
    .join(
      '',
    )}</select><ol id="file-lines" class="file-lines" aria-label="File with line numbers"></ol>${
    reviewing
      ? `<div class="review-form"><h3>Your review</h3><p class="micro">Click a line above to attach feedback, or enter its number.</p><label for="comment-line">Line number</label><input id="comment-line" type="number" min="1" value="1" /><label for="comment-text">Line comment</label><textarea id="comment-text" rows="3" maxlength="2000"></textarea>${button('Add line comment', 'add-comment', true)}<ul id="comments"></ul><fieldset><legend>Before approving</legend>${Object.entries(
          labels,
        )
          .map(
            ([key, label]) =>
              `<label class="check-row"><input type="checkbox" name="${key}" />${label}</label>`,
          )
          .join(
            '',
          )}${detail.validation.findings.some((f) => f.rule === 'INJECTION') ? '<label class="check-row"><input type="checkbox" name="clear_injection" />I reviewed and cleared the prompt-injection flags</label>' : ''}</fieldset><label for="review-note">Review note</label><textarea id="review-note" rows="3" maxlength="2000"></textarea><label for="reject-reason">Reason, if rejecting</label><select id="reject-reason"><option value="">Choose a reason</option value="spam">Spam</option><option value="abuse">Abuse</option><option value="out_of_scope">Out of scope</option></select><div class="actions">${button('Approve & publish', 'approve')}${button('Request changes', 'request-changes', true)}${button('Reject', 'reject', true)}</div></div>`
      : ''
  }`;
  content!.append(panel);
  const select = document.getElementById('inspect-file') as HTMLSelectElement;
  const renderLines = () => {
    document.getElementById('file-lines')!.innerHTML = detail.files[select.value]!.split('\n')
      .map(
        (line, i) =>
          `<li>${reviewing ? `<button type="button" data-line="${i + 1}" aria-label="Comment on line ${i + 1}">${e(line) || ' '}</button>` : `<code>${e(line) || ' '}</code>`}</li>`,
      )
      .join('');
  };
  select.addEventListener('change', renderLines);
  renderLines();
  panel.addEventListener('click', (event) => {
    const line = (event.target as HTMLElement).closest<HTMLElement>('[data-line]')?.dataset.line;
    if (line) {
      (document.getElementById('comment-line') as HTMLInputElement).value = line;
      document.getElementById('comment-text')!.focus();
    }
  });
  act('close-inspection', () => {
    panel.remove();
  });
  const comments: Feedback['comments'] = [];
  act('add-comment', () => {
    const input = document.getElementById('comment-text') as HTMLTextAreaElement;
    const line = Number((document.getElementById('comment-line') as HTMLInputElement).value);
    if (
      !input.value.trim() ||
      !Number.isInteger(line) ||
      line < 1 ||
      line > detail.files[select.value]!.split('\n').length
    )
      throw new Error('Choose an existing line and add a comment.');
    comments.push({ file: select.value, line, text: input.value });
    document.getElementById('comments')!.innerHTML = comments
      .map((c) => `<li>${e(c.file)}:${c.line} — ${e(c.text)}</li>`)
      .join('');
    input.value = '';
    say('Line comment added.');
  });
  for (const [id, decision] of [
    ['approve', 'approve'],
    ['request-changes', 'request_changes'],
    ['reject', 'reject'],
  ])
    act(id!, async () => {
      const checklist = Object.fromEntries(
        Object.keys(labels).map((key) => [
          key,
          panel.querySelector<HTMLInputElement>(`[name="${key}"]`)!.checked,
        ]),
      );
      const note = (document.getElementById('review-note') as HTMLTextAreaElement).value;
      await api(`${reviewApi}/decision`, {
        template_id: detail.slug,
        version: detail.version,
        decision,
        checklist,
        comments,
        ...(note ? { note } : {}),
        reason: (document.getElementById('reject-reason') as HTMLSelectElement).value,
        clear_injection:
          panel.querySelector<HTMLInputElement>('[name="clear_injection"]')?.checked ?? false,
      });
      await reviewPage();
      say(
        decision === 'approve'
          ? 'Published. The template is now available in the marketplace.'
          : 'Feedback sent. The template is back in the creator’s drafts.',
      );
    });
  panel.scrollIntoView({
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    block: 'start',
  });
}
async function start() {
  say(
    root!.dataset.product === 'submissions' ? 'Loading your submissions…' : 'Loading your account…',
  );
  try {
    const account = await api<Account>('/api/account');
    say('');
    if (root!.dataset.product === 'admin' && account.user.role !== 'admin') {
      content!.textContent = 'Not authorized.';
      return;
    }
    // Skill v2 advertises the claim contract with null. Older API deployments
    // omit the field, so existing account access survives the staged rollout.
    if (root!.dataset.product === 'report') await reportPage();
    else if (account.user.username === null) claimUsername();
    else if (root!.dataset.product === 'submissions') await submissionsPage();
    else if (root!.dataset.product === 'upload') upload(account);
    else if (root!.dataset.product === 'admin') {
      if (account.user.role !== 'admin') {
        content!.textContent = 'Not authorized.';
        return;
      }
      await reviewPage();
    } else if (root!.dataset.product === 'review') await reviewPage();
    else accountPage(account);
  } catch (error) {
    if (error instanceof RequestError && error.status === 401) {
      if (root!.dataset.product === 'upload') {
        content!.innerHTML =
          '<p>Have a <code>.mrec</code> file ready? <a href="/account">Open your account</a> to upload it, or use the prompt above to share with Muse.</p>';
        say('');
        return;
      }
      content!.innerHTML = `<a class="button" href="/api/auth/login?return_to=${encodeURIComponent(location.pathname)}">Continue with Google</a>`;
      say('');
    } else {
      say(
        error instanceof RequestError &&
          error.status === 403 &&
          ['review', 'admin'].includes(root!.dataset.product!)
          ? 'Not authorized.'
          : 'Could not load this page. Please try again.',
      );
    }
  }
}
if (root && content) {
  const manualUpload = document.querySelector<HTMLDetailsElement>('#manual-upload');
  if (manualUpload) {
    let loaded = false;
    manualUpload.addEventListener('toggle', () => {
      if (manualUpload.open && !loaded) {
        loaded = true;
        void start();
      }
    });
    if (new URLSearchParams(location.search).has('template')) manualUpload.open = true;
  } else void start();
}
