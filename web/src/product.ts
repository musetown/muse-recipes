import { escape as e } from '../site/render';
import { copyPrompt } from './copy';
import {
  describedVersion,
  gallery,
  lasting,
  versionShots,
  manageTemplate,
  submissionsList,
  type Detail,
  type Template,
  type Version,
  type Feedback,
} from './submissions';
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
  /** listing: live by link, decide listing. update: listed template's new version. held: flagged. */
  kind?: 'listing' | 'update' | 'held';
  share_url?: string | null;
}
const QUEUE_LABELS: Record<string, string> = {
  listing: 'Pending listing review · live by link',
  update: 'Update to a listed template · not live until approved',
  held: 'Held by the safety scan · not live until approved',
};
const queueLabel = (r: Review) =>
  r.status === 'publishing'
    ? 'Approval needs finishing'
    : (QUEUE_LABELS[r.kind ?? ''] ?? 'Awaiting review');
interface Inspection extends Detail {
  slug: string;
  files: Record<string, string>;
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
  const role =
    account.user.role === 'admin'
      ? '<a href="/admin">Admin</a>'
      : account.user.role === 'reviewer'
        ? '<a href="/review">Review queue</a>'
        : '';
  // Who is signed in goes under the page title, so the submissions start high on the page.
  const lede = root!.querySelector<HTMLElement>('.page-heading p');
  if (lede)
    lede.innerHTML = `<span class="account-identity">${[
      e(account.user.name),
      e(account.user.email),
      account.user.username
        ? `<a href="/@${encodeURIComponent(account.user.username)}">@${e(account.user.username)}</a>`
        : '',
    ]
      .filter(Boolean)
      .map((part) => `<span>${part}</span>`)
      .join('')}</span>`;
  content!.innerHTML = `${submissionsList(account.templates)}<section class="account-data"><h2>Manage account</h2><details class="delete-account"><summary>Delete account</summary><p>Your account is deactivated immediately. Personal data is erased after a 30-day grace period. Published templates become “Former creator”; those with fewer than 10 installs and no ratings are unpublished. Your ratings are removed and totals recalculated.</p><label for="delete-confirm">Type DELETE to confirm</label><input id="delete-confirm" autocomplete="off" />${button('Delete my account', 'delete', true)}</details></section><p class="account-links">${role}<a href="/api/auth/logout" id="logout">Sign out</a></p>`;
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
/** One submitted template: shown at once from the account data, then filled in from its bundle. */
async function managePage(account: Account, slug: string) {
  const heading = root!.querySelector<HTMLElement>('.page-heading');
  if (heading) heading.hidden = true;
  const t = account.templates.find((template) => template.slug === slug);
  if (!t) {
    content!.innerHTML =
      '<section class="empty-account"><h2>Template not found.</h2><p>It is not one of your submissions.</p><a href="/account">Back to your account</a></section>';
    return;
  }
  const render = (detail?: Inspection) => {
    // Images already on the page stay as they are: private links are short-lived and each load is a read of the file.
    const kept = new Map(
      [...content!.querySelectorAll<HTMLElement>('[data-keep]')].map((el) => [el.dataset.keep, el]),
    );
    content!.innerHTML = manageTemplate(t, detail);
    for (const el of content!.querySelectorAll<HTMLElement>('[data-keep]')) {
      const old = kept.get(el.dataset.keep);
      if (old?.querySelector('img')) el.replaceWith(old);
    }
    for (const copy of content!.querySelectorAll<HTMLButtonElement>('button[data-link]'))
      listen(copy, 'click', async () => {
        const status = document.getElementById('share-status')!;
        try {
          await navigator.clipboard.writeText(copy.dataset.link!);
          copy.textContent = 'Copied';
          status.textContent = 'Link copied.';
          setTimeout(() => (copy.textContent = 'Copy link'), 1800);
        } catch {
          status.textContent = 'Copy unavailable. Select the link and copy it manually.';
        }
      });
    // Every action is a prompt for Muse: open its dialog, copy from it, close it.
    for (const opener of content!.querySelectorAll<HTMLElement>('[data-dialog]'))
      opener.addEventListener('click', () =>
        (document.getElementById(opener.dataset.dialog!) as HTMLDialogElement | null)?.showModal(),
      );
    for (const box of content!.querySelectorAll<HTMLDialogElement>('dialog')) {
      box.querySelector('[data-close]')?.addEventListener('click', () => box.close());
      // A click on the backdrop lands on the dialog itself, not on its contents.
      box.addEventListener('click', (event) => {
        if (event.target === box) box.close();
      });
      for (const copy of box.querySelectorAll<HTMLButtonElement>('[data-copy]'))
        copy.addEventListener('click', () => void copyPrompt(copy));
    }
    // Deleting is done here, after the dialog has said what it does.
    listen(document.getElementById('confirm-delete'), 'click', async (event) => {
      const button = event.currentTarget as HTMLButtonElement;
      const note = document.getElementById('delete-status')!;
      button.disabled = true;
      note.textContent = 'Deleting…';
      try {
        await api('/api/my/templates/delete', { template_id: t.slug, confirm: true });
        location.assign('/account');
      } catch (error) {
        button.disabled = false;
        note.textContent =
          error instanceof Error ? error.message : 'Could not delete it. Please try again.';
      }
    });
    // The file itself, by a short-lived private link; nothing about its contents is shown here.
    t.versions.forEach((v, j) =>
      act(`download-${j}`, async () => {
        const { bundle_url: url } = await api<Inspection>(
          `/api/my/templates/${t.slug}/${v.version}`,
        );
        if (!/^(https:\/\/|\/)[^\s"'<>]*$/.test(url)) throw new Error('Could not get the file.');
        location.assign(url);
      }),
    );
  };
  // Pressing a version's images shows that version's screenshots in the gallery.
  content!.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-version]');
    const version = button?.dataset.version;
    const box = document.getElementById('manage-gallery');
    if (!button || !version || !box) return;
    for (const other of content!.querySelectorAll('[data-version]'))
      other.setAttribute('aria-pressed', String(other === button));
    const show = (fresh?: { url: string; alt: string }[] | null) => {
      box.innerHTML = gallery(t, version, fresh);
      box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    // Public files can be shown again as they are; private links have expired by now, so ask for new ones.
    if (lasting(versionShots(t, version))) return show();
    box.innerHTML =
      '<div class="manage-shots manage-shots-empty"><p class="micro">Loading screenshots…</p></div>';
    api<Inspection>(`/api/my/templates/${t.slug}/${version}`)
      .then((detail) => show(detail.screenshots))
      .catch(() => {
        show(null);
        say('Could not load this version’s screenshots. Please try again.');
      });
  });
  render();
  const version = describedVersion(t);
  if (!version) return;
  try {
    render(await api<Inspection>(`/api/my/templates/${t.slug}/${version}`));
  } catch (error) {
    if (error instanceof RequestError && error.status === 401) throw error;
    // The list data still stands; only the bundle's screenshots and notes are missing.
    render({ version, manifest: null, screenshots: [], slug: t.slug } as unknown as Inspection);
    say('Could not load this template’s screenshots and notes. Please try again.');
  }
}
interface ReportEntry {
  share_url?: string | null;
  id: string;
  reporter_id?: string;
  template_id: string | null;
  message: string;
  status: string;
  response: string | null;
}
async function adminReports() {
  const { reports } = await api<{ reports: ReportEntry[] }>('/api/admin/reports');
  const section = document.createElement('section');
  section.className = 'detail-section';
  section.innerHTML = `<h2>Reports</h2>${reports.length ? reports.map((r, i) => `<article class="template-row"><h3>${r.template_id ? (r.share_url ? `<a href="${e(r.share_url)}">${e(r.template_id)}</a>` : e(r.template_id)) : 'Account or service issue'}</h3><p>${e(r.message)}</p><label for="report-response-${i}">Response to reporter</label><textarea id="report-response-${i}" maxlength="2000" rows="3"></textarea><p class="micro">Use Live Templates below to take content down, listed or unlisted.</p>${button('Resolve report', `resolve-report-${i}`, true)}</article>`).join('') : '<p>No open reports.</p>'}`;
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
      say('Report resolved.');
    }),
  );
}
async function adminFeedback() {
  interface Entry {
    feedback_id: string;
    reporter_id: string;
    user: { name: string; username: string | null };
    type: string;
    message: string;
    context: Record<string, string>;
    at: string;
    status: string;
    resolved_at: string | null;
  }
  const section = document.createElement('section');
  section.className = 'detail-section';
  section.innerHTML =
    '<h2>Ohhana feedback</h2><p class="micro">Private bugs and feedback about Ohhana.</p>';
  content!.append(section);
  let cursor: string | null = null;
  const seen = new Set<string>();
  const load = async () => {
    const page = await api<{ feedback: Entry[]; next_cursor: string | null }>(
      `/api/admin/feedback${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
    );
    section.querySelector('[data-load-feedback]')?.remove();
    for (const entry of page.feedback) {
      if (seen.has(entry.feedback_id)) continue;
      seen.add(entry.feedback_id);
      const article = document.createElement('article');
      article.className = 'template-row';
      article.innerHTML = `<h3>${e(entry.type)} · ${e(entry.status)}</h3><p class="micro">${e(entry.user.username ? `@${entry.user.username}` : entry.user.name)} · ${e(entry.at)}</p><p>${e(entry.message)}</p>${Object.entries(
        entry.context,
      )
        .map(([key, value]) => `<p class="micro">${e(key)}: ${e(value)}</p>`)
        .join(
          '',
        )}${entry.resolved_at ? `<p class="micro">Resolved ${e(entry.resolved_at)}</p>` : ''}`;
      if (entry.status === 'open') {
        const resolve = document.createElement('button');
        resolve.type = 'button';
        resolve.className = 'button secondary';
        resolve.textContent = 'Resolve feedback';
        listen(resolve, 'click', async () => {
          resolve.disabled = true;
          try {
            await api('/api/admin/feedback/resolve', {
              feedback_id: entry.feedback_id,
              reporter_id: entry.reporter_id,
            });
            article.querySelector('h3')!.textContent = `${entry.type} · resolved`;
            resolve.remove();
            say('Feedback resolved.');
          } catch (error) {
            say(error instanceof Error ? error.message : 'Could not resolve feedback.');
            resolve.disabled = false;
          }
        });
        article.append(resolve);
      }
      section.append(article);
    }
    cursor = page.next_cursor;
    if (!seen.size && !cursor) section.insertAdjacentHTML('beforeend', '<p>No feedback yet.</p>');
    if (cursor) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'button secondary';
      more.dataset.loadFeedback = '';
      more.textContent = 'Load more feedback';
      listen(more, 'click', async () => {
        more.disabled = true;
        try {
          await load();
        } catch (error) {
          say(error instanceof Error ? error.message : 'Could not load feedback.');
          more.disabled = false;
        }
      });
      section.append(more);
    }
  };
  await load();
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
    rating_flags?: {
      share_url?: string | null;
      slug: string;
      title: string;
      rating_count: number;
    }[];
  }>(reviewApi);
  content!.innerHTML = `<div class="section-title"><h2>Review queue</h2><span class="micro">${queue.items.length} pending</span></div><p class="micro">New templates are live by link as soon as they are submitted. Your decision is whether to list them on ohhana.ai. Updates to listed templates and flagged submissions are not live until approved. Reject takes the template down.</p><div class="review-list">${queue.items.length ? queue.items.map((r, i) => `<article class="review-row"><div><h3>${e(r.title)}</h3><p class="micro">v${e(r.version)} · ${e(queueLabel(r))}${r.share_url ? ` · <a href="${e(r.share_url)}">Open link</a>` : ''}</p></div>${button('Review template →', `review-${i}`, true)}</article>`).join('') : '<div class="empty-account"><p>No submissions awaiting review.</p></div>'}</div>`;
  if (queue.rating_flags?.length)
    content!.insertAdjacentHTML(
      'beforeend',
      `<section class="detail-section"><h2>Flagged ratings</h2><p class="micro">Unusual rating activity flagged for human review.</p>${queue.rating_flags.map((r) => `<p><a href="${e(r.share_url ?? '')}">${e(r.title)}</a> · ${r.rating_count} ratings</p>`).join('')}</section>`,
    );
  queue.items.forEach((r, i) =>
    act(`review-${i}`, async () => {
      const detail = await api<Inspection>(`${reviewApi}/${r.slug}/${r.version}`);
      showInspection(detail, true, r.kind);
    }),
  );
  if (root!.dataset.product === 'admin') {
    await adminReports();
    await adminFeedback();
    await publishedTemplates();
  }
}
async function publishedTemplates() {
  interface Published {
    share_url?: string;
    slug: string;
    title: string;
    version: string;
    visibility?: string;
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
      throw new Error('Could not load all live templates.');
    if (cursor) seen.add(cursor);
  } while (cursor);
  const section = document.createElement('section');
  section.className = 'detail-section';
  section.innerHTML = `<h2>Live Templates</h2><p class="micro">Listed and unlisted templates. Both open by link.</p>${templates.length ? templates.map((t, i) => `<article class="template-row"><h3><a href="${e(t.share_url ?? '')}">${e(t.title)}</a></h3><p class="micro">v${e(t.version)}${t.visibility ? ` · ${e(t.visibility === 'listed' ? 'Listed' : 'Unlisted')}` : ''}</p><details><summary>Take down</summary><label for="takedown-reason-${i}">Reason for taking down</label><textarea id="takedown-reason-${i}" maxlength="2000" rows="3"></textarea><p class="micro">The link stops working, it leaves the catalog and new installs stop. The creator will see this reason.</p>${button('Take down template', `takedown-${i}`, true)}</details></article>`).join('') : '<p>No live templates.</p>'}`;
  content!.append(section);
  templates.forEach((t, i) =>
    act(`takedown-${i}`, async () => {
      const reason = (
        document.getElementById(`takedown-reason-${i}`) as HTMLTextAreaElement
      ).value.trim();
      if (!reason) throw new Error('Enter a reason for taking it down.');
      await api('/api/admin/takedown', { template_id: t.slug, reason });
      await reviewPage();
      say('Template taken down. The reason is available to the creator in their account.');
    }),
  );
}
function showInspection(detail: Inspection, reviewing: boolean, kind?: Review['kind']) {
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
          )}${detail.validation.findings.some((f) => f.rule === 'INJECTION') ? '<label class="check-row"><input type="checkbox" name="clear_injection" />I reviewed and cleared the prompt-injection flags</label>' : ''}</fieldset><label for="review-note">Review note</label><textarea id="review-note" rows="3" maxlength="2000"></textarea><label for="reject-reason">Reason, if rejecting</label><select id="reject-reason"><option value="">Choose a reason</option><option value="spam">Spam</option><option value="abuse">Abuse</option><option value="out_of_scope">Out of scope</option></select><div class="actions">${button(kind === 'update' ? 'Approve update' : 'List on website', 'approve')}${button('Request changes', 'request-changes', true)}${button('Reject & take down', 'reject', true)}</div></div>`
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
          ? 'Listed. The template now appears on ohhana.ai.'
          : decision === 'reject'
            ? 'Rejected. The template is taken down and the creator can see the reason.'
            : kind === 'listing'
              ? 'Feedback sent. The template stays live by link and unlisted.'
              : 'Feedback sent. The version is back in the creator’s drafts.',
      );
    });
  panel.scrollIntoView({
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    block: 'start',
  });
}
async function start() {
  say('Loading your account…');
  try {
    const account = await api<Account>('/api/account');
    say('');
    if (root!.dataset.product === 'admin' && account.user.role !== 'admin') {
      content!.textContent = 'Not authorized.';
      return;
    }
    // Skill v2 advertises the claim contract with null. Older API deployments
    // omit the field, so existing account access survives the staged rollout.
    if (account.user.username === null) claimUsername();
    else if (root!.dataset.product === 'admin') {
      if (account.user.role !== 'admin') {
        content!.textContent = 'Not authorized.';
        return;
      }
      await reviewPage();
    } else if (root!.dataset.product === 'review') await reviewPage();
    else {
      const slug = new URLSearchParams(location.search).get('template');
      if (slug) await managePage(account, slug);
      else accountPage(account);
    }
  } catch (error) {
    if (error instanceof RequestError && error.status === 401) {
      content!.innerHTML = `<a class="button" href="/api/auth/login?return_to=${encodeURIComponent(location.pathname + location.search)}">Continue with Google</a>`;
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
if (root && content) void start();
