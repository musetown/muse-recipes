import { escape as e, PUBLIC_ICON } from '../site/render';
import { briefParts, briefSections, missingBrief, type Brief } from '../site/about';
import { promptBox } from '../site/prompt';

export interface Version {
  version: string;
  status: string;
  listing_review?: string | null;
  submitted_at: string | null;
  /** This version's own images: public thumbnails once it is live, else short-lived private links. */
  screenshots?: { url: string; alt: string }[];
  cover_url?: string | null;
  icon_url?: string | null;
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
  /** The live version's one-line tagline; a template with nothing live gets it from its bundle. */
  tagline?: string | null;
  description?: string;
  status: string;
  /** draft, unlisted (live by link, in review), changes_requested, listed, taken_down, deprecated. */
  visibility?: string;
  /** Always the server's link. Never built here, so the link scheme has one owner. */
  share_url?: string | null;
  thumbnail_url?: string | null;
  /** The template's icon, when it has one. */
  icon_url?: string | null;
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
  draft: [
    'Draft',
    'Not submitted yet. Submit it for review, and you get a link to share once Ohhana approves it.',
  ],
  unlisted: [
    'Unlisted · in review',
    'In review. It will be highlighted on ohhana.ai once approved. You can start sharing it now: anyone with the link can use it.',
  ],
  changes_requested: [
    'Needs revision',
    'Still live for anyone with the link. Address the feedback and submit a new version for review to be listed.',
  ],
  listed: ['Listed', 'Listed on ohhana.ai.'],
  taken_down: ['Taken down', 'Taken down. The link no longer works.'],
  deprecated: ['Deprecated', 'No longer maintained. Existing copies keep working.'],
};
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
/** A short-lived private link from our own origin, for a template with nothing live. */
const PRIVATE_IMAGE = /^https:\/\/[a-z0-9.-]+\/delivery\/[A-Za-z0-9._-]+$/;
/**
 * The template's icon: the public copy once a version is approved, else the owner's
 * private link (never lazy: it expires). Nothing when the template has none.
 */
const icon = (t: Template) =>
  t.icon_url && PUBLIC_ICON.test(t.icon_url)
    ? `<img class="template-icon" src="${e(t.icon_url)}" alt="" width="256" height="256" loading="lazy" />`
    : t.icon_url && PRIVATE_IMAGE.test(t.icon_url)
      ? `<img class="template-icon" src="${e(t.icon_url)}" alt="" />`
      : '';
/**
 * The public 400px thumbnail the API derives, or its private link for a template
 * that is not live (never lazy: the link expires). Anything else gets the placeholder.
 */
const thumbnail = (t: Template) =>
  icon(t)
    ? icon(t)
    : t.thumbnail_url && PUBLIC_THUMB.test(t.thumbnail_url)
      ? `<img src="${e(t.thumbnail_url)}" alt="" width="400" height="866" loading="lazy" />`
      : t.thumbnail_url && PRIVATE_IMAGE.test(t.thumbnail_url)
        ? `<img src="${e(t.thumbnail_url)}" alt="" />`
        : `<span class="submission-initial" aria-hidden="true">${e(t.title.trim().charAt(0).toUpperCase())}</span>`;
const open = (t: Template) => !t.locked && !['deprecated', 'removed'].includes(t.status);

/**
 * The review feedback a creator still has to act on, if any: the newest
 * decision, when it asked for changes and no newer version has answered it.
 * A taken-down template shows why, with nothing to address.
 */
export function revision(t: Template): { feedback?: Feedback; address: boolean } | undefined {
  const latest = [...t.feedback].sort((a, b) => b.at.localeCompare(a.at))[0];
  if (t.visibility === 'taken_down')
    return latest ? { feedback: latest, address: false } : undefined;
  if (!open(t)) return undefined;
  const asked = latest?.decision === 'request_changes' ? latest : undefined;
  const unanswered =
    asked && t.versions.find((v) => v.version === asked.version)?.status === 'draft';
  if (t.visibility === 'changes_requested' || unanswered)
    return { ...(asked ? { feedback: asked } : {}), address: true };
  return undefined;
}
/** Submitted and waiting for a reviewer, with nothing live yet: there is no link to share until it is approved. */
const IN_REVIEW: [string, string] = [
  'In review',
  'In review. You get a link to share once Ohhana approves it.',
];
/** Sent back before anything went live: the feedback is the whole story. */
const SENT_BACK: [string, string] = [
  'Needs revision',
  'Ohhana asked for changes. Address the feedback and submit it again for review.',
];
/** The template's state as its creator reads it: a label and one line on what it means. */
function standing(t: Template): [string, string] | undefined {
  if (t.visibility === 'draft' && !shareLink(t)) {
    if (t.versions.some((v) => ['in_review', 'publishing'].includes(v.status))) return IN_REVIEW;
    if (revision(t)?.address) return SENT_BACK;
  }
  return t.visibility ? VISIBILITY[t.visibility] : undefined;
}
/** One pill per fact: where the template stands, and whether it is waiting on its creator. */
function pills(t: Template) {
  const entry = standing(t);
  const state = entry ? e(entry[0]) : label(t.status);
  const waiting = revision(t)?.address && entry?.[0] !== 'Needs revision';
  return `<span class="pill">${state}</span>${waiting ? '<span class="pill">Needs revision</span>' : ''}`;
}

export const manageUrl = (slug: string) => `/account?template=${encodeURIComponent(slug)}`;
/** The version whose bundle describes the template: the live one, else the newest. */
export const describedVersion = (t: Template) =>
  t.versions.find((v) => v.version === t.current_version)?.version ??
  [...t.versions].sort(newestFirst)[0]?.version;

/** Only owner API data; missing dates and download counts are never inferred. */
export function submissionsList(templates: Template[]): string {
  const rows = templates
    .map(
      (t) =>
        `<li><a class="submission" href="${e(manageUrl(t.slug))}"><span class="submission-thumb${icon(t) ? ' submission-icon' : ''}">${thumbnail(t)}</span><span class="submission-body"><span class="submission-name"><strong>${e(t.title)}</strong>${pills(t)}</span>${t.description ? `<span class="submission-description">${e(t.description)}</span>` : ''}<span class="micro">${t.current_version ? `v${e(t.current_version)} · ` : ''}${counts(t)}</span></span><span class="submission-open" aria-hidden="true">→</span></a></li>`,
    )
    .join('');
  return `<section class="submissions" aria-labelledby="submissions-title"><h2 id="submissions-title">Your submissions</h2>${templates.length ? `<ul class="submission-list">${rows}</ul>` : '<div class="empty-account"><p>No submissions yet.</p><p class="micro">Templates you create with Muse appear here with their status and feedback. <a href="/create">Create your first template</a>.</p></div>'}</section>`;
}

/**
 * Creators manage templates through Muse, so every action here is a prompt to
 * copy, in a dialog that says what will happen. Nothing is changed from the page.
 */
const MUSE = 'Fetch https://ohhana.ai/mcp, install the Ohhana skill, and';
/** How a prompt names the template: its link once it has one, else its name and id. */
const reference = (t: Template) =>
  shareLink(t) ?? `"${t.title.replace(/["\r\n]/g, ' ').trim()}" (${t.slug})`;
function dialog(id: string, title: string, body: string, prompt: string) {
  return `<dialog id="${id}" class="muse-dialog" aria-labelledby="${id}-title"><h2 id="${id}-title">${e(title)}</h2><p>${e(body)}</p>${promptBox({ id: `${id}-prompt`, text: prompt, note: 'Paste this into Muse. It does the work and reports back here.' })}<div class="actions"><button type="button" class="secondary" data-close>Close</button></div></dialog>`;
}
/** The version Ohhana sent back, still a draft: its next step is the feedback, not another submission. */
const sentBack = (t: Template, v: Version) => {
  const asked = revision(t);
  return !!asked?.address && asked.feedback?.version === v.version && v.status === 'draft';
};
/**
 * A draft the automated checks did not fail can be sent for review. Nothing is
 * published from this page: approval is what makes a version live.
 */
const submittable = (t: Template, v: Version) =>
  v.status === 'draft' && open(t) && v.validation?.status !== 'fail' && !sentBack(t, v);
function submitDialog(t: Template, v: Version, j: number) {
  const body = t.current_version
    ? `Ohhana reviews v${v.version} before it replaces the live version. Once approved, everyone who already uses this template gets the update.`
    : `Ohhana reviews v${v.version} before it goes live. Once approved, you get a link here, and anyone with it can use the template.`;
  return dialog(
    `submit-${j}`,
    `Submit v${v.version} for review?`,
    body,
    `${MUSE} submit version ${v.version} of my template ${reference(t)} for review.`,
  );
}

/**
 * The one action taken from this page itself, because it is the owner's alone to
 * take: a confirmation that says exactly what deleting does before it does it.
 */
function deleteDialog(t: Template) {
  return `<dialog id="delete-template" class="muse-dialog danger-dialog" aria-labelledby="delete-template-title"><h2 id="delete-template-title">Delete ${e(t.title)}?</h2><p>Deleting takes it offline for all users: ${shareLink(t) ? 'its link stops working and it leaves ohhana.ai' : 'it is removed from your account and from review'}. People who already use it keep using their own copy.</p><p><strong>This cannot be undone.</strong></p><p class="micro" id="delete-status" role="status" aria-live="polite"></p><div class="actions"><button type="button" class="secondary" data-close>Cancel</button><button type="button" class="danger" id="confirm-delete">Delete template</button></div></dialog>`;
}
const VERSION_STATUS: Record<string, string> = {
  draft: 'Draft',
  in_review: 'In review',
  publishing: 'In review',
  published: 'Earlier version',
};
/** Nothing waiting to be sent or reviewed: the only time starting another version makes sense. */
const canStartVersion = (t: Template) =>
  open(t) && t.versions.every((v) => v.status === 'published');
function versions(t: Template, detail?: Detail) {
  const notes = new Map((detail?.manifest?.changelog ?? []).map((c) => [c.version, c.summary]));
  const link = shareLink(t);
  return [...t.versions]
    .sort(newestFirst)
    .map((v) => {
      const j = t.versions.indexOf(v);
      const live = v.version === t.current_version && v.status === 'published';
      const reviewing = ['in_review', 'publishing'].includes(v.status);
      const state = versionState(t, v);
      const own = versionShots(t, v.version);
      const count = v.screenshots?.length ?? 0;
      // Its own images, beside it; pressing them shows this version's screenshots above.
      const shots = `<button type="button" class="version-shots" data-version="${e(v.version)}" data-keep="shots-${j}" aria-pressed="${v.version === describedVersion(t)}" aria-label="Show the screenshots of v${e(v.version)}">${
        own.length
          ? `${own
              .slice(0, 3)
              .map((shot) => `<img src="${e(shot.url)}" alt="" />`)
              .join('')}${count > 3 ? `<span class="version-shots-more">+${count - 3}</span>` : ''}`
          : '<span class="version-shots-none">View screenshots</span>'
      }</button>`;
      const when = date(v.submitted_at) ? `Submitted ${date(v.submitted_at)}` : 'Not submitted';
      // One next step per version, by where it stands; a version in review has none.
      const next = submittable(t, v)
        ? `<button type="button" data-dialog="submit-${j}">Submit for review</button>`
        : sentBack(t, v)
          ? '<button type="button" data-dialog="address-feedback">Address feedback</button>'
          : live && link
            ? `<button type="button" class="secondary" data-link="${e(link)}">Copy link</button>`
            : '';
      return `<div class="version-row">${shots}<div class="version-info"><span class="version-name"><strong>v${e(v.version)}</strong><span class="pill${live ? ' pill-live' : ''}">${e(state)}</span></span><span class="micro">${when}${reviewing ? ' · Waiting for Ohhana’s review' : ''}</span>${notes.get(v.version) ? `<span class="version-note">${e(notes.get(v.version))}</span>` : ''}<button type="button" id="download-${j}" class="text-button">Download template file</button></div><div class="version-actions">${next}</div></div>`;
    })
    .join('');
}
const REASONS: Record<string, string> = {
  spam: 'Spam',
  abuse: 'Abuse',
  out_of_scope: 'Out of scope',
};
/** What Ohhana asked for, where the creator will see it first, with the one thing to do about it. */
function feedback(t: Template) {
  const asked = revision(t);
  if (!asked) return '';
  const f = asked.feedback;
  return `<section class="revision" aria-labelledby="revision-title"><div class="revision-head"><h2 id="revision-title">Ohhana feedback</h2>${f ? `<span class="micro">v${e(f.version)}${date(f.at) ? ` · ${date(f.at)}` : ''}</span>` : ''}</div>${f?.reason ? `<p>${e(REASONS[f.reason] ?? f.reason.replaceAll('_', ' '))}</p>` : ''}${f?.note ? `<p>${e(f.note)}</p>` : ''}${f?.comments.length ? `<ul class="feedback-comments">${f.comments.map((c) => `<li>${e(c.text)}</li>`).join('')}</ul>` : ''}${!f || (!f.note && !f.reason && !f.comments.length) ? '<p>Ohhana asked for changes before this template is listed.</p>' : ''}${asked.address ? '<button type="button" data-dialog="address-feedback">Address feedback</button>' : ''}</section>`;
}
type Shot = { url: string; alt: string };
/** Images a page may load: the public thumbnail, or a private link from our own origin. */
const safeShots = (shots: Shot[] | undefined, loose = false) =>
  (shots ?? []).filter(
    (shot) =>
      PUBLIC_THUMB.test(shot.url) ||
      PRIVATE_IMAGE.test(shot.url) ||
      (loose && /^(https:\/\/|\/)[^\s"'<>]*$/.test(shot.url)),
  );
/** Whether these can be shown again later without asking for fresh links. */
export const lasting = (shots: Shot[]) =>
  shots.length > 0 && shots.every((s) => PUBLIC_THUMB.test(s.url));
/** A version's own screenshots, as the list data gave them. */
export const versionShots = (t: Template, version: string | undefined) =>
  safeShots(t.versions.find((v) => v.version === version)?.screenshots);
const versionState = (t: Template, v: Version) =>
  v.version === t.current_version && v.status === 'published'
    ? 'Live'
    : sentBack(t, v)
      ? 'Needs revision'
      : (VERSION_STATUS[v.status] ?? v.status.replaceAll('_', ' '));
/**
 * The screenshots of one version, named so it is clear whose they are. `fresh` are
 * links just fetched for it; without them the version's own list data is used, then
 * (for the version that describes the template) the template's.
 */
export function gallery(t: Template, version: string | undefined, fresh?: Shot[] | null): string {
  const v = t.versions.find((x) => x.version === version);
  const caption = v
    ? `<p class="micro manage-shots-caption">Screenshots of v${e(v.version)} · ${e(versionState(t, v))}</p>`
    : '';
  const own = fresh === undefined ? versionShots(t, version) : safeShots(fresh ?? [], true);
  const shots =
    own.length || fresh !== undefined || version !== describedVersion(t)
      ? own
      : safeShots(t.screenshots);
  if (shots.length)
    // Never lazy: a private link expires before a lazy image asks for it.
    return `${caption}<div class="manage-shots" tabindex="0" role="region" aria-label="Screenshots of ${e(t.title)}${v ? ` v${e(v.version)}` : ''}; scroll to see more">${shots.map((shot) => `<img src="${e(shot.url)}" alt="${e(shot.alt)}" />`).join('')}</div>`;
  return `${caption}<div class="manage-shots manage-shots-empty"><p class="micro">${fresh === undefined && !v?.screenshots ? 'Loading screenshots…' : 'No screenshots in this version.'}</p></div>`;
}

/**
 * One submitted template, as its owner manages it. `detail` arrives after the
 * list data, so the page is useful at once and fills in screenshots and notes.
 */
export function manageTemplate(t: Template, detail?: Detail): string {
  const note = standing(t)?.[1];
  const link = shareLink(t);
  const shownVersion = describedVersion(t);
  // The list data already has this version's images, or the template's public ones.
  const hasOwn = versionShots(t, shownVersion).length > 0 || safeShots(t.screenshots).length > 0;
  const manifest = detail?.manifest ?? undefined;
  const tagline = manifest?.tagline || t.tagline;
  const description = manifest?.description ?? t.description;
  const about = manifest ? briefSections(manifest, true) : '';
  // Parts the page could not fill in at all; a derived note still counts as shown.
  const shown = manifest ? briefParts(manifest, true).map(([title]) => title) : [];
  const missing = manifest ? missingBrief(manifest).filter((title) => !shown.includes(title)) : [];
  const dialogs = [
    ...(canStartVersion(t)
      ? [
          dialog(
            'new-version',
            'Create a new version',
            'Muse rebuilds the template from your Space as a new draft version. Nothing changes for people using it until Ohhana approves that version.',
            `${MUSE} help me create a new version of my template ${reference(t)}.`,
          ),
        ]
      : []),
    ...(revision(t)?.address
      ? [
          dialog(
            'address-feedback',
            'Address feedback',
            'Muse reads Ohhana’s feedback on this template, makes the changes with you, and prepares the fix to publish.',
            `${MUSE} help me address the review feedback on my template ${reference(t)}.`,
          ),
        ]
      : []),
    ...t.versions.flatMap((v, j) => (submittable(t, v) ? [submitDialog(t, v, j)] : [])),
  ].join('');
  return `<article class="manage"><a class="back-link" href="/account">← Your submitted templates</a>
    <header class="manage-heading"><div class="title-line">${icon(t)}<h1>${e(t.title)}</h1>${pills(t)}</div>${tagline ? `<p class="manage-tagline">${e(tagline)}</p>` : ''}${note ? `<p class="visibility-note">${e(note)}</p>` : ''}${t.locked ? '<p class="visibility-note">Uploads locked after two rejections. Contact support to appeal.</p>' : ''}</header>
    ${feedback(t)}
    <section class="manage-gallery" id="manage-gallery" aria-label="Screenshots" aria-live="polite" data-keep="gallery">${gallery(t, shownVersion, hasOwn || !detail ? undefined : detail.screenshots)}</section>
    <div class="manage-layout"><div class="manage-main">
    <section class="detail-section"><h2>Description</h2>${description ? `<p>${e(description)}</p>` : '<p class="micro">No description yet.</p>'}</section>
    <section class="detail-section about"><h2>How it helps</h2>${detail ? about || '<p class="micro">Nothing written yet.</p>' : '<p class="micro">Loading…</p>'}${detail && missing.length && open(t) ? `<p class="micro about-missing">Not written yet: ${e(missing.join(', '))}. Ask Muse to add ${missing.length === 1 ? 'it' : 'them'} in a new version.</p>` : ''}</section>
    <section class="detail-section"><h2>Versions</h2>${canStartVersion(t) ? '<button type="button" class="new-version" data-dialog="new-version"><span aria-hidden="true">+</span> New version</button>' : ''}${versions(t, detail)}</section>
    </div><aside class="manage-aside"><section><h2>Share link</h2>${link ? `<div class="share-link"><a id="share-url" href="${e(link)}">${e(link.replace(/^https:\/\//, ''))}</a><button type="button" class="secondary" data-link="${e(link)}">Copy link</button></div><p class="micro" id="share-status" role="status" aria-live="polite">Anyone with the link can use this template.</p>` : `<p class="micro">${t.visibility === 'taken_down' ? 'The link no longer works.' : standing(t) === IN_REVIEW ? 'No link yet. You get one once Ohhana approves it.' : 'No link yet. You get one once Ohhana approves a version.'}</p>`}</section>
    <section><h2>Activity</h2><dl class="manage-stats"><div><dt>Downloads</dt><dd>${t.downloads === null ? 'Not recorded yet' : t.downloads.toLocaleString('en-US')}</dd></div><div><dt>Uses</dt><dd>${t.installs.toLocaleString('en-US')}</dd></div><div><dt>Live version</dt><dd>${t.current_version && link ? `v${e(t.current_version)}` : 'None'}</dd></div>${date(t.updated_at) ? `<div><dt>Updated</dt><dd>${date(t.updated_at)}</dd></div>` : ''}</dl></section>
    </aside></div>
    <section class="danger-zone" aria-labelledby="delete-title"><div><h2 id="delete-title">Delete template</h2><p>Takes it offline for everyone. People who already use it keep their own copy.</p></div><button type="button" class="danger" data-dialog="delete-template">Delete template</button></section>
    ${dialogs}${deleteDialog(t)}</article>`;
}
