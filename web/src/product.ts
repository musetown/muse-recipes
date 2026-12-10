import { escape as e } from '../site/render';
interface Finding {
  rule: string;
  message: string;
  severity: string;
}
interface Version {
  version: string;
  status: string;
  validation?: { status: string; findings: Finding[] };
}
interface Feedback {
  version: string;
  decision: string;
  reviewer: string;
  note: string;
  reason: string | null;
  comments: { file: string; line: number; text: string }[];
}
interface Template {
  slug: string;
  title: string;
  status: string;
  locked: boolean;
  installs: number;
  downloads: number | null;
  versions: Version[];
  feedback: Feedback[];
}
interface Account {
  user: { name: string; email: string; role: string; public_creator_id: string };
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
const content = document.getElementById('product-content');
const status = document.getElementById('product-status');
const say = (message: string) => {
  if (status) status.textContent = message;
};
class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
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
  const result = (await response.json()) as {
    message?: string;
    error?: string;
    findings?: Finding[];
  };
  if (!response.ok)
    throw new RequestError(
      result.findings?.map((f) => `${f.rule}: ${f.message}`).join('\n') ||
        result.message ||
        result.error ||
        'Please try again.',
      response.status,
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
  content!.innerHTML = `<div class="workspace-columns"><section><h2>A small bundle. A fresh start.</h2><p>Upload a <code>.mrec</code> bundle made with the Muse template skill. We’ll check the structure, screenshots, and privacy before you send it for review.</p><form id="upload-form"><label for="template-choice">Template</label><select id="template-choice"><option value="">New template</option>${account.templates
    .filter((t) => !t.locked)
    .map((t) => `<option value="${e(t.slug)}">Update ${e(t.title)}</option>`)
    .join(
      '',
    )}</select><label class="file-drop" for="bundle"><strong>Choose your template bundle</strong><span>.mrec · up to 25 MB</span><input id="bundle" type="file" accept=".mrec,.zip,application/zip" required /></label><label class="check-row"><input type="checkbox" required /> I’ve removed personal data from the template, screenshots, and examples.</label><button class="button" type="submit">Check & save draft</button></form><div id="upload-result" aria-live="polite"></div></section><aside class="workspace-note"><h2>Before you share</h2><ol><li>Make the Space start empty.</li><li>Add a few useful customization questions.</li><li>Include real, anonymous screenshots.</li><li>Record a fresh-paste build check.</li></ol><p>Nothing goes public until a reviewer approves it. You can follow progress in <a href="/account">your account</a>.</p><details><summary>Your creator ID</summary><p>Use this in <code>author.muse_account_id</code> when preparing your bundle.</p><code class="break-all">${e(account.user.public_creator_id)}</code></details><a href="/start">Connect Muse to prepare a template ↗</a></aside></div>`;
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
        `<h2>Saved as a private draft.</h2>${findings(saved.validation)}${button('Send for review', 'submit-review')} <a href="/account">View my templates</a>`;
      act('submit-review', async () => {
        await api('/api/my/templates/submit', { template_id: saved.slug, version: saved.version });
        document.getElementById('submit-review')!.remove();
        say('Sent for review. Follow feedback in your account.');
      });
      say('Your draft is ready. It is visible only to you until you submit it to the reviewer.');
    } catch (error) {
      say(error instanceof Error ? error.message : 'Upload failed. Please try again.');
    } finally {
      submit.disabled = false;
    }
  });
}
function accountPage(account: Account) {
  content!.innerHTML = `<div class="account-intro"><div><h2>${e(account.user.name)}</h2><p>${e(account.user.email)}</p></div><div class="actions"><a class="button" href="/upload">Share a template</a>${['reviewer', 'admin'].includes(account.user.role) ? '<a class="button secondary" href="/review">Review queue</a>' : ''}</div></div><section class="account-templates"><div class="section-title"><h2>Your templates</h2><span class="micro">${account.templates.length} total</span></div>${account.templates.length ? account.templates.map((t, i) => `<article class="template-row"><div class="section-title"><h3>${e(t.title)}</h3><span class="pill">${e(t.status.replaceAll('_', ' '))}</span></div><p class="micro">${t.downloads === null ? 'Downloads not recorded yet' : `Downloaded ${t.downloads} times`} · Used ${t.installs} times${t.locked ? ' · Uploads locked after two rejections. Contact support to appeal.' : ''}</p>${t.versions.map((v, j) => `<div class="version-row"><span>v${e(v.version)} · ${e(v.status.replaceAll('_', ' '))}</span><div>${v.status === 'draft' && !t.locked ? button('Send for review', `submit-${i}-${j}`, true) : ''} ${button('View bundle', `inspect-${i}-${j}`, true)}</div></div>`).join('')}${t.feedback.map((f) => `<details class="feedback"><summary>${e(f.decision.replaceAll('_', ' '))} · v${e(f.version)} · ${e(f.reviewer)}</summary><p>${e(f.reason ?? '')} ${e(f.note)}</p>${f.comments.map((c) => `<p><code>${e(c.file)}:${c.line}</code> ${e(c.text)}</p>`).join('')}</details>`).join('')}${!t.locked ? `<a class="text-link" href="/upload?template=${e(t.slug)}">Upload a revision ↗</a>` : ''}</article>`).join('') : '<div class="empty-account"><h3>Your first template starts here.</h3><p>A useful Space could be someone else’s next starting point.</p><a href="/upload">Share a template ↗</a></div>'}</section><section class="account-data"><h2>Your data, in your hands.</h2><p>Export your profile, all template versions, review feedback, ratings, and installs as JSON.</p>${button('Export my data', 'export', true)}<p id="export-result" role="status"></p><details class="delete-account"><summary>Delete account</summary><p>Your account is deactivated immediately. Personal data is erased after a 30-day grace period. Published templates become “Former creator”; those with fewer than 10 installs and no ratings are unpublished. Your ratings are removed and totals recalculated.</p><label for="delete-confirm">Type DELETE to confirm</label><input id="delete-confirm" autocomplete="off" />${button('Delete my account', 'delete', true)}</details></section><p><a href="/api/auth/logout" id="logout">Sign out</a></p>`;
  account.templates.forEach((t, i) =>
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
  act('export', async () => {
    const result = await api<{ download_url: string }>('/api/account/export');
    const link = document.createElement('a');
    link.href = result.download_url;
    link.textContent = 'Download your JSON export';
    link.download = 'muse-recipes-account.json';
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
  }>('/api/review');
  content!.innerHTML = `<div class="section-title"><h2>Ready for your review</h2><span class="micro">${queue.items.length} pending</span></div><p class="micro">Submitted templates are private to their creator and reviewers.</p><div class="review-list">${queue.items.length ? queue.items.map((r, i) => `<article class="review-row"><div><h3>${e(r.title)}</h3><p class="micro">v${e(r.version)} · ${e(r.status === 'publishing' ? 'Approval needs finishing' : 'Awaiting review')}</p></div>${button('Review template →', `review-${i}`, true)}</article>`).join('') : '<div class="empty-account"><h3>All caught up.</h3><p>New submissions will appear here.</p></div>'}</div>`;
  if (queue.rating_flags?.length)
    content!.insertAdjacentHTML(
      'beforeend',
      `<section class="detail-section"><h2>Ratings to look at</h2><p class="micro">Unusual rating activity flagged for human review.</p>${queue.rating_flags.map((r) => `<p><a href="/recipe/${e(r.slug)}">${e(r.title)}</a> · ${r.rating_count} ratings</p>`).join('')}</section>`,
    );
  queue.items.forEach((r, i) =>
    act(`review-${i}`, async () => {
      const detail = await api<Inspection>(`/api/review/${r.slug}/${r.version}`);
      showInspection(detail, true);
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
      await api('/api/review/decision', {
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
  panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
async function start() {
  say('Loading your account…');
  try {
    const account = await api<Account>('/api/account');
    say('');
    if (root!.dataset.product === 'upload') upload(account);
    else if (root!.dataset.product === 'review') await reviewPage();
    else accountPage(account);
  } catch (error) {
    if (error instanceof RequestError && error.status === 401) {
      if (root!.dataset.product === 'upload') {
        content!.innerHTML =
          '<p>Have a <code>.mrec</code> file ready? <a href="/account">Open your account</a> to upload it, or use the prompt above to share with Muse.</p>';
        say('');
        return;
      }
      content!.innerHTML = `<section class="sign-in-card"><h2>A little something of your own.</h2><p>Sign in to share templates and keep track of your contributions.</p><a class="button" href="/api/auth/login?return_to=${encodeURIComponent(location.pathname)}">Continue with Google</a><p class="micro">Browsing and copying templates is always open.</p></section>`;
      say('');
    } else {
      say(
        error instanceof RequestError && error.status === 403
          ? 'This page is available to reviewers only.'
          : 'Could not load your account. Please try again.',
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
