import { escape as e } from '../site/render';
import { briefParts, briefSections, missingBrief, type Brief } from '../site/about';

export interface Version {
  version: string;
  status: string;
  listing_review?: string | null;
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
  description?: string;
  status: string;
  /** draft, unlisted (live by link, in review), changes_requested, listed, taken_down, deprecated. */
  visibility?: string;
  /** Always the server's link. Never built here, so the link scheme has one owner. */
  share_url?: string | null;
  thumbnail_url?: string | null;
  /** Public 400px thumbnails of the live version's screenshots; empty when nothing is live. */
  screenshots?: { url: string; alt: string }[];
  current_version: string | null;
  updated_at?: string;
  locked: boolean;
  installs: number;
  downloads: number | null;
  versions: Version[];
  feedback: Feedback[];
}
/** The owner's private read of one version: its manifest and short-lived screenshot links. */
export interface Detail {
  version: string;
  manifest?: {
    tagline?: string;
    description?: string;
    brief?: Brief;
    slots?: { label: string }[];
    changelog?: { version: string; summary: string }[];
  } | null;
  screenshots: { url: string; alt: string }[];
}

const label = (value: string) => e(value.replaceAll('_', ' '));
const VISIBILITY: Record<string, [string, string]> = {
  draft: ['Draft', 'Not shared yet. Submit a version to get a link you can share.'],
  unlisted: [
    'Unlisted · in review',
    'In review. It will be highlighted on ohhana.ai once approved. You can start sharing it now: anyone with the link can use it.',
  ],
  changes_requested: [
    'Unlisted · changes requested',
    'Still live for anyone with the link. Address the feedback below and submit a new version to be listed.',
  ],
  listed: ['Listed', 'Listed on ohhana.ai.'],
  taken_down: ['Taken down', 'Taken down. The link no longer works. See the reason below.'],
  deprecated: ['Deprecated', 'No longer maintained. Existing copies keep working.'],
};
function visibility(t: Template) {
  const entry = t.visibility ? VISIBILITY[t.visibility] : undefined;
  return entry ? { pill: e(entry[0]), note: entry[1] } : { pill: label(t.status), note: '' };
}
function date(value: string | null | undefined) {
  if (!value || Number.isNaN(Date.parse(value))) return '';
  return `<time datetime="${e(value)}">${e(new Date(value).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }))}</time>`;
}
const counts = (t: Template) =>
  `${t.downloads === null ? 'Downloads not recorded yet' : `${t.downloads} ${t.downloads === 1 ? 'download' : 'downloads'}`} · ${t.installs} ${t.installs === 1 ? 'use' : 'uses'}`;
const newestFirst = (a: Version, b: Version) =>
  b.version.localeCompare(a.version, undefined, { numeric: true });
/** The link the server issued, if it is one a page may link to. */
const shareLink = (t: Template) =>
  t.share_url && /^https:\/\/[^\s"'<>]+$/.test(t.share_url) ? t.share_url : undefined;
const PUBLIC_THUMB =
  /^\/assets\/templates\/[a-z0-9-]+\/\d+\.\d+\.\d+\/[a-f0-9]{32}\/assets\/screenshots\/thumbs\/[a-z0-9-]+-400\.webp$/;
/** Only the public 400px thumbnail the API derives; anything else gets the placeholder. */
const thumbnail = (t: Template) =>
  t.thumbnail_url && PUBLIC_THUMB.test(t.thumbnail_url)
    ? `<img src="${e(t.thumbnail_url)}" alt="" width="400" height="866" loading="lazy" />`
    : `<span class="submission-initial" aria-hidden="true">${e(t.title.trim().charAt(0).toUpperCase())}</span>`;

export const manageUrl = (slug: string) => `/account?template=${encodeURIComponent(slug)}`;
/** The version whose bundle describes the template: the live one, else the newest. */
export const describedVersion = (t: Template) =>
  t.versions.find((v) => v.version === t.current_version)?.version ??
  [...t.versions].sort(newestFirst)[0]?.version;

/** Only owner API data; missing dates and download counts are never inferred. */
export function submissionsList(templates: Template[]): string {
  const rows = templates
    .map((t) => {
      const feedback = t.visibility === 'changes_requested' ? ' · Feedback to address' : '';
      return `<li><a class="submission" href="${e(manageUrl(t.slug))}"><span class="submission-thumb">${thumbnail(t)}</span><span class="submission-body"><span class="submission-name"><strong>${e(t.title)}</strong><span class="pill">${visibility(t).pill}</span></span>${t.description ? `<span class="submission-description">${e(t.description)}</span>` : ''}<span class="micro">${t.current_version ? `v${e(t.current_version)} · ` : ''}${counts(t)}${feedback}</span></span><span class="submission-open" aria-hidden="true">→</span></a></li>`;
    })
    .join('');
  return `<section class="submissions" aria-labelledby="submissions-title"><div class="section-title"><h2 id="submissions-title">Your submissions</h2><a class="button secondary" href="/create">Create a template</a></div>${templates.length ? `<ul class="submission-list">${rows}</ul>` : '<div class="empty-account"><p>No submissions yet.</p><p class="micro">Templates you create with Muse appear here with their status and review feedback.</p></div>'}</section>`;
}

const VERSION_STATUS: Record<string, string> = {
  draft: 'Draft',
  in_review: 'In review',
  publishing: 'In review',
  published: 'Published',
};
function versions(t: Template, detail?: Detail) {
  const open = !t.locked && !['removed', 'deprecated'].includes(t.status);
  const notes = new Map((detail?.manifest?.changelog ?? []).map((c) => [c.version, c.summary]));
  return [...t.versions]
    .sort(newestFirst)
    .map((v) => {
      const j = t.versions.indexOf(v);
      const live = v.version === t.current_version && v.status === 'published';
      return `<div class="version-row"><div class="version-info"><span><strong>v${e(v.version)}</strong> · ${live ? 'Live' : v.status === 'published' ? 'Earlier version' : e(VERSION_STATUS[v.status] ?? v.status.replaceAll('_', ' '))}</span><span class="micro">${date(v.submitted_at) ? `Submitted ${date(v.submitted_at)}` : 'Not submitted'}</span>${notes.get(v.version) ? `<span class="version-note">${e(notes.get(v.version))}</span>` : ''}</div><div class="version-actions">${v.status === 'draft' && open ? `<button type="button" id="submit-${j}" class="secondary">Submit</button>` : ''}<button type="button" id="inspect-${j}" class="secondary">View bundle</button></div></div>`;
    })
    .join('');
}
const DECISIONS: Record<string, string> = {
  approve: 'Approved',
  request_changes: 'Changes requested',
  reject: 'Rejected',
  takedown: 'Taken down',
};
function feedback(t: Template) {
  if (!t.feedback.length) return '<p class="micro">No review feedback yet.</p>';
  return [...t.feedback]
    .sort((a, b) => b.at.localeCompare(a.at))
    .map(
      (f) =>
        `<article class="feedback"><h3>v${e(f.version)} · ${DECISIONS[f.decision] ?? label(f.decision)}</h3><p class="micro">${e(f.reviewer)}${date(f.at) ? ` · ${date(f.at)}` : ''}</p>${f.reason ? `<p>${label(f.reason)}</p>` : ''}${f.note ? `<p>${e(f.note)}</p>` : ''}${f.comments.length ? `<ul class="feedback-comments">${f.comments.map((c) => `<li><code>${e(c.file)}:${e(String(c.line))}</code> ${e(c.text)}</li>`).join('')}</ul>` : ''}</article>`,
    )
    .join('');
}
function gallery(t: Template, detail?: Detail) {
  const strip = (shots: { url: string; alt: string }[]) =>
    `<div class="manage-shots" tabindex="0" role="region" aria-label="Screenshots of ${e(t.title)}; scroll to see more">${shots.map((shot) => `<img src="${e(shot.url)}" alt="${e(shot.alt)}" />`).join('')}</div>`;
  // A live template shows the same public files as its template page, at once.
  const live = (t.screenshots ?? []).filter((shot) => PUBLIC_THUMB.test(shot.url));
  if (live.length) return strip(live);
  if (!detail)
    return '<div class="manage-shots manage-shots-empty"><p class="micro">Loading screenshots…</p></div>';
  // Not live yet: private, short-lived links from our own origin; never lazy, or they expire before they load.
  const shots = detail.screenshots.filter((shot) => /^(https:\/\/|\/)[^\s"'<>]*$/.test(shot.url));
  return shots.length
    ? strip(shots)
    : '<div class="manage-shots manage-shots-empty"><p class="micro">No screenshots in this version.</p></div>';
}

/**
 * One submitted template, as its owner manages it. `detail` arrives after the
 * list data, so the page is useful at once and fills in screenshots and notes.
 */
export function manageTemplate(t: Template, detail?: Detail): string {
  const state = visibility(t);
  const link = shareLink(t);
  const manifest = detail?.manifest ?? undefined;
  const description = manifest?.description ?? t.description;
  const about = manifest ? briefSections(manifest, true) : '';
  // Parts the page could not fill in at all; a derived note still counts as shown.
  const shown = manifest ? briefParts(manifest, true).map(([title]) => title) : [];
  const missing = manifest ? missingBrief(manifest).filter((title) => !shown.includes(title)) : [];
  const open = !t.locked && !['deprecated', 'removed'].includes(t.status);
  return `<article class="manage"><a class="back-link" href="/account">← Your submissions</a>
    <header class="manage-heading"><div class="title-line"><h1>${e(t.title)}</h1><span class="pill">${state.pill}</span></div>${manifest?.tagline ? `<p class="manage-tagline">${e(manifest.tagline)}</p>` : ''}${state.note ? `<p class="visibility-note">${e(state.note)}</p>` : ''}${t.locked ? '<p class="visibility-note">Uploads locked after two rejections. Contact support to appeal.</p>' : ''}</header>
    <section class="manage-gallery" aria-label="Screenshots">${gallery(t, detail)}</section>
    <div class="manage-layout"><div class="manage-main">
    <section class="detail-section"><h2>Description</h2>${description ? `<p>${e(description)}</p>` : '<p class="micro">No description yet.</p>'}</section>
    <section class="detail-section about"><h2>How it helps</h2>${detail ? about || '<p class="micro">Nothing written yet.</p>' : '<p class="micro">Loading…</p>'}${detail && missing.length && open ? `<p class="micro about-missing">Not written yet: ${e(missing.join(', '))}. Ask Muse to add ${missing.length === 1 ? 'it' : 'them'} in a new version.</p>` : ''}</section>
    <section class="detail-section"><h2>Versions</h2>${versions(t, detail)}</section>
    <section class="detail-section"><h2>Review feedback</h2>${feedback(t)}</section>
    </div><aside class="manage-aside"><section><h2>Share link</h2>${link ? `<div class="share-link"><a id="share-url" href="${e(link)}">${e(link.replace(/^https:\/\//, ''))}</a><button type="button" id="copy-share" class="secondary" data-link="${e(link)}">Copy link</button></div><p class="micro" id="share-status" role="status" aria-live="polite">Anyone with the link can use this template.</p>` : `<p class="micro">${t.visibility === 'taken_down' ? 'The link no longer works.' : 'No link yet. Submit a version to get one.'}</p>`}</section>
    <section><h2>Activity</h2><dl class="manage-stats"><div><dt>Downloads</dt><dd>${t.downloads === null ? 'Not recorded yet' : t.downloads.toLocaleString('en-US')}</dd></div><div><dt>Uses</dt><dd>${t.installs.toLocaleString('en-US')}</dd></div><div><dt>Live version</dt><dd>${t.current_version && link ? `v${e(t.current_version)}` : 'None'}</dd></div>${date(t.updated_at) ? `<div><dt>Updated</dt><dd>${date(t.updated_at)}</dd></div>` : ''}</dl></section>
    ${open ? '<p class="manage-next"><a href="/create">Create a new version with Muse</a></p>' : ''}</aside></div></article>`;
}
