import { escape as e } from '../site/render';

export interface Version {
  version: string;
  status: string;
  submitted_at: string | null;
  validation?: { status: string; findings: { rule: string; message: string; severity: string }[] };
}
export interface Feedback {
  version: string;
  decision: string;
  reviewer: string;
  at: string;
  note: string;
  reason: string | null;
  comments: { file: string; line: number; text: string }[];
}
export interface Template {
  slug: string;
  title: string;
  status: string;
  /** draft, unlisted (live by link, in review), changes_requested, listed, taken_down, deprecated. */
  visibility?: string;
  share_url?: string | null;
  current_version: string | null;
  locked: boolean;
  installs: number;
  downloads: number | null;
  versions: Version[];
  feedback: Feedback[];
}
const label = (value: string) => e(value.replaceAll('_', ' '));
const VISIBILITY: Record<string, [string, (url: string) => string]> = {
  draft: ['Draft', () => 'Not shared yet. Submit a version to get a link you can share.'],
  unlisted: [
    'Unlisted · in review',
    (url) =>
      `In review. It will be highlighted on ohhana.ai once approved. You can start sharing it now — anyone with the link can use it: <a href="${url}">${url}</a>`,
  ],
  changes_requested: [
    'Unlisted · changes requested',
    (url) =>
      `Still live for anyone with the link: <a href="${url}">${url}</a>. Address the feedback below and submit a new version to be listed.`,
  ],
  listed: ['Listed', (url) => `Listed on ohhana.ai: <a href="${url}">${url}</a>`],
  taken_down: ['Taken down', () => 'Taken down. The link no longer works. See the reason below.'],
  deprecated: ['Deprecated', () => 'No longer maintained. Existing copies keep working.'],
};
function visibility(t: Template) {
  const entry = t.visibility ? VISIBILITY[t.visibility] : undefined;
  if (!entry) return { pill: label(t.status), note: '' };
  return {
    pill: e(entry[0]),
    note: `<p class="visibility-note">${entry[1](e(t.share_url ?? ''))}</p>`,
  };
}
function date(value: string | null) {
  if (!value || Number.isNaN(Date.parse(value))) return '';
  return `<time datetime="${e(value)}">${e(new Date(value).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }))}</time>`;
}

/** Only owner API data; missing dates and download counts are never inferred. */
export function submissionsList(templates: Template[]): string {
  return `<section class="account-templates" aria-label="Submitted templates">${templates.length ? templates.map((t, i) => `<article class="template-row"><div class="section-title"><h2>${e(t.title)}</h2><span class="pill">${visibility(t).pill}</span></div>${visibility(t).note}<p class="micro">${t.downloads === null ? 'Downloads not recorded yet' : `${t.downloads} downloads`} · ${t.installs} uses${t.locked ? ' · Uploads locked after two rejections. Contact support to appeal.' : ''}</p>${t.versions.map((v, j) => `<div class="version-row"><div class="version-info"><span>v${e(v.version)} · ${label(v.status)}</span><span class="micro">${date(v.submitted_at) ? `Submitted ${date(v.submitted_at)}` : 'Not submitted'}</span></div><div>${v.status === 'draft' && !t.locked && !['removed', 'deprecated'].includes(t.status) ? `<button type="button" id="submit-${i}-${j}" class="secondary">Submit</button>` : ''}<button type="button" id="inspect-${i}-${j}" class="secondary">View bundle</button></div></div>`).join('')}${t.feedback.length ? t.feedback.map((f) => `<details class="feedback"><summary>Review feedback · v${e(f.version)} · ${label(f.decision)}</summary><p class="micro">${e(f.reviewer)}${date(f.at) ? ` · ${date(f.at)}` : ''}</p>${f.reason ? `<p>${label(f.reason)}</p>` : ''}${f.note ? `<p>${e(f.note)}</p>` : ''}${f.comments.map((c) => `<p><code>${e(c.file)}:${e(String(c.line))}</code> ${e(c.text)}</p>`).join('')}</details>`).join('') : '<p class="micro">No review feedback yet.</p>'}<div class="submission-links">${(t.share_url !== undefined ? t.share_url : t.status === 'published' && t.current_version) ? `<a href="/recipe/${encodeURIComponent(t.slug)}">View live template</a>` : ''}${!t.locked && !['deprecated', 'removed'].includes(t.status) ? `<a href="/create">Create a new version with Muse</a>` : ''}</div></article>`).join('') : '<p>No submissions yet.</p>'}</section>`;
}
