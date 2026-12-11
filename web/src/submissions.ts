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

/** A state's label, how its pill is coloured, and one plain line on what it means. */
type Standing = [label: string, tone: string, note: string];
const VISIBILITY: Record<string, Standing> = {
  draft: ['Draft', 'draft', 'Not submitted. Nobody else can see it yet.'],
  unlisted: ['In review', 'review', 'Ohhana is reviewing it. Anyone with the link can use it.'],
  changes_requested: [
    'Needs revision',
    'revision',
    'Ohhana asked for changes. The link still works.',
  ],
  listed: ['Live', 'live', 'Live on ohhana.ai.'],
  taken_down: ['Taken down', 'off', 'Taken down. The link no longer works.'],
  deprecated: ['Deprecated', 'off', 'No longer maintained. Existing copies keep working.'],
};
function date(value: string | null | undefined) {
  if (!value || Number.isNaN(Date.parse(value))) return '';
  return `<time datetime="${e(value)}">${e(new Date(value).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }))}</time>`;
}
const counts = (t: Template) =>
  `${t.downloads === null ? '' : `${t.downloads} ${t.downloads === 1 ? 'download' : 'downloads'} · `}${t.installs} ${t.installs === 1 ? 'use' : 'uses'}`;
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
/** The newest version: the only one that can go to review. */
const newest = (t: Template) => [...t.versions].sort(newestFirst)[0];
const inReview = (v: Version) => ['in_review', 'publishing'].includes(v.status);
/** The version Ohhana is looking at now, if any. Nothing else is submitted while it waits. */
const reviewing = (t: Template) => [...t.versions].sort(newestFirst).find(inReview);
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
    asked &&
    t.versions.find((v) => v.version === asked.version)?.status === 'draft' &&
    newest(t)?.version === asked.version;
  if (t.visibility === 'changes_requested' || unanswered)
    return { ...(asked ? { feedback: asked } : {}), address: true };
  return undefined;
}
/** The template's state as its creator reads it. */
function standing(t: Template): Standing | undefined {
  const waiting = reviewing(t);
  if (t.visibility === 'draft' && !shareLink(t)) {
    if (waiting)
      return [
        'In review',
        'review',
        `Ohhana is reviewing v${waiting.version}. You get a link to share once it is approved.`,
      ];
    if (revision(t)?.address)
      return [
        'Needs revision',
        'revision',
        'Ohhana asked for changes. Address the feedback, then submit it again.',
      ];
  }
  const entry = t.visibility ? VISIBILITY[t.visibility] : undefined;
  // A live template with an update waiting: say both, the live one first.
  if (entry && t.visibility === 'listed' && waiting && t.current_version)
    return [
      entry[0],
      entry[1],
      `v${t.current_version} is live. Ohhana is reviewing v${waiting.version}.`,
    ];
  return entry;
}
const pill = (text: string, tone: string) => `<span class="pill pill-${tone}">${e(text)}</span>`;
/** One pill per fact: where the template stands, and whether something of it is waiting. */
function pills(t: Template) {
  const entry = standing(t);
  const state = entry ? pill(entry[0], entry[1]) : pill(t.status.replaceAll('_', ' '), 'draft');
  const extra =
    revision(t)?.address && entry?.[0] !== 'Needs revision'
      ? pill('Needs revision', 'revision')
      : reviewing(t) && entry?.[0] !== 'In review'
        ? pill('Update in review', 'review')
        : '';
  return `${state}${extra}`;
}
/** Where the newest work stands, in a few words: the line a creator scans the list for. */
function progress(t: Template) {
  const live = t.current_version && shareLink(t) ? t.current_version : undefined;
  const v = reviewing(t) ?? newest(t);
  const when = v && date(v.submitted_at);
  return [
    ...(live ? [`v${e(live)} live`] : []),
    ...(v && v.version !== live
      ? [`v${e(v.version)} ${when ? `submitted ${when}` : 'not submitted'}`]
      : []),
  ].join(' · ');
}

export const manageUrl = (slug: string) => `/account?template=${encodeURIComponent(slug)}`;
/** The version whose bundle describes the template: the live one, else the newest. */
export const describedVersion = (t: Template) =>
  t.versions.find((v) => v.version === t.current_version)?.version ??
  [...t.versions].sort(newestFirst)[0]?.version;

/** Only owner API data; missing dates and download counts are never inferred. */
export function submissionsList(templates: Template[]): string {
  const rows = templates
    .map((t) => {
      const line = t.tagline || t.description;
      const facts = [progress(t), ...(shareLink(t) ? [counts(t)] : [])].filter(Boolean);
      return `<li><a class="submission" href="${e(manageUrl(t.slug))}"><span class="submission-thumb${icon(t) ? ' submission-icon' : ''}">${thumbnail(t)}</span><span class="submission-body"><span class="submission-name"><strong>${e(t.title)}</strong>${pills(t)}</span>${line ? `<span class="submission-description">${e(line)}</span>` : ''}<span class="micro">${facts.join(' · ')}</span></span><span class="submission-open" aria-hidden="true">→</span></a></li>`;
    })
    .join('');
  return `<section class="submissions" aria-labelledby="submissions-title"><h2 id="submissions-title">Your submitted templates</h2>${templates.length ? `<ul class="submission-list">${rows}</ul>` : '<div class="empty-account"><p>No templates yet.</p><p class="micro"><a href="/create">Create your first template</a>.</p></div>'}</section>`;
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
  return `<dialog id="${id}" class="muse-dialog" aria-labelledby="${id}-title"><h2 id="${id}-title">${e(title)}</h2><p>${e(body)}</p>${promptBox({ id: `${id}-prompt`, text: prompt, note: 'Paste this into Muse.' })}<div class="actions"><button type="button" class="secondary" data-close>Close</button></div></dialog>`;
}
/** The version Ohhana sent back, still a draft: its next step is the feedback, not another submission. */
const sentBack = (t: Template, v: Version) => {
  const asked = revision(t);
  return !!asked?.address && asked.feedback?.version === v.version && v.status === 'draft';
};
/** A draft that a newer version replaced. It is kept, but it never goes to review. */
const superseded = (t: Template, v: Version) =>
  v.status === 'draft' && newest(t)?.version !== v.version;
/**
 * Only the newest version can be sent for review, only as a draft the automated
 * checks did not fail, and only while nothing else of the template is in review.
 * Nothing is published from this page: approval is what makes a version live.
 */
export const submittable = (t: Template, v: Version) =>
  v.status === 'draft' &&
  open(t) &&
  v.validation?.status !== 'fail' &&
  !sentBack(t, v) &&
  !superseded(t, v) &&
  !reviewing(t);
/** The one next step a version offers, if it has one. */
export function nextStep(t: Template, v: Version): 'submit' | 'address' | 'copy' | undefined {
  if (submittable(t, v)) return 'submit';
  if (sentBack(t, v)) return 'address';
  if (v.version === t.current_version && v.status === 'published' && shareLink(t)) return 'copy';
  return undefined;
}
function submitDialog(t: Template, v: Version, j: number) {
  const body = t.current_version
    ? `Ohhana reviews v${v.version} before it replaces the live version.`
    : `Ohhana reviews v${v.version} before it goes live. Once approved, you get a link to share.`;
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
  return `<dialog id="delete-template" class="muse-dialog danger-dialog" aria-labelledby="delete-template-title"><h2 id="delete-template-title">Delete ${e(t.title)}?</h2><p>Deleting your template will take it off the Ohhana platform, but users already using it will keep their local copy.</p><p><strong>This cannot be undone.</strong></p><p class="micro" id="delete-status" role="status" aria-live="polite"></p><div class="actions"><button type="button" class="secondary" data-close>Cancel</button><button type="button" class="danger" id="confirm-delete">Delete template</button></div></dialog>`;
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
      const waiting = reviewing(t);
      const state = versionState(t, v);
      const own = versionShots(t, v.version);
      const count = v.screenshots?.length ?? 0;
      // Its own images, beside it; pressing them shows this version's screenshots above.
      const shots = `<button type="button" class="version-shots" data-version="${e(v.version)}" data-keep="shots-${j}" aria-pressed="${v.version === describedVersion(t)}" aria-label="Show the screenshots of v${e(v.version)}">${
        own.length
          ? `${own
              .slice(0, 3)
              .map((shot) => `<img src="${e(shot.url)}" alt=""${lazy(shot)} />`)
              .join('')}${count > 3 ? `<span class="version-shots-more">+${count - 3}</span>` : ''}`
          : '<span class="version-shots-none">View screenshots</span>'
      }</button>`;
      // What happened to it, then why it has no next step when it has none.
      const facts = [
        date(v.submitted_at) ? `Submitted ${date(v.submitted_at)}` : 'Not submitted',
        ...(inReview(v) ? ['Waiting for Ohhana’s review'] : []),
        ...(superseded(t, v) ? [`Replaced by v${e(newest(t)!.version)}`] : []),
        ...(v.status === 'draft' && !superseded(t, v) && !sentBack(t, v) && waiting
          ? [`Can be submitted after v${e(waiting.version)} is reviewed`]
          : []),
        ...(v.status === 'draft' && v.validation?.status === 'fail' && !superseded(t, v)
          ? ['Has problems to fix before it can be submitted']
          : []),
      ];
      const step = nextStep(t, v);
      const next =
        step === 'submit'
          ? `<button type="button" data-dialog="submit-${j}">Submit for review</button>`
          : step === 'address'
            ? '<button type="button" data-dialog="address-feedback">Address feedback</button>'
            : step === 'copy'
              ? `<button type="button" class="secondary" data-link="${e(link)}">Copy link</button>`
              : '';
      return `<div class="version-row${superseded(t, v) ? ' version-old' : ''}">${shots}<div class="version-info"><span class="version-name"><strong>v${e(v.version)}</strong>${pill(state[0], state[1])}</span><span class="micro">${facts.join(' · ')}</span>${notes.get(v.version) ? `<span class="version-note">${e(notes.get(v.version))}</span>` : ''}<button type="button" id="download-${j}" class="text-button">Download template file</button></div><div class="version-actions">${next}</div></div>`;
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
/** A public thumbnail can wait until it is near the screen; a private link expires, so it cannot. */
const lazy = (shot: Shot) => (PUBLIC_THUMB.test(shot.url) ? ' loading="lazy"' : '');
/** A version's state and the colour of its pill. */
const versionState = (t: Template, v: Version): [string, string] =>
  v.version === t.current_version && v.status === 'published'
    ? ['Live', 'live']
    : sentBack(t, v)
      ? ['Needs revision', 'revision']
      : superseded(t, v)
        ? ['Superseded', 'off']
        : inReview(v)
          ? ['In review', 'review']
          : v.status === 'draft'
            ? ['Draft', 'draft']
            : [VERSION_STATUS[v.status] ?? v.status.replaceAll('_', ' '), 'off'];
/**
 * The screenshots of one version, named so it is clear whose they are. `fresh` are
 * links just fetched for it; without them the version's own list data is used, then
 * (for the version that describes the template) the template's.
 */
export function gallery(t: Template, version: string | undefined, fresh?: Shot[] | null): string {
  const v = t.versions.find((x) => x.version === version);
  const caption = v
    ? `<p class="micro manage-shots-caption">Screenshots of v${e(v.version)} · ${e(versionState(t, v)[0])}</p>`
    : '';
  const own = fresh === undefined ? versionShots(t, version) : safeShots(fresh ?? [], true);
  const shots =
    own.length || fresh !== undefined || version !== describedVersion(t)
      ? own
      : safeShots(t.screenshots);
  if (shots.length)
    return `${caption}<div class="manage-shots" tabindex="0" role="region" aria-label="Screenshots of ${e(t.title)}${v ? ` v${e(v.version)}` : ''}; scroll to see more">${shots.map((shot) => `<img src="${e(shot.url)}" alt="${e(shot.alt)}"${lazy(shot)} />`).join('')}</div>`;
  return `${caption}<div class="manage-shots manage-shots-empty"><p class="micro">${fresh === undefined && !v?.screenshots ? 'Loading screenshots…' : 'No screenshots in this version.'}</p></div>`;
}

/**
 * One submitted template, as its owner manages it. `detail` arrives after the
 * list data, so the page is useful at once and fills in screenshots and notes.
 */
export function manageTemplate(t: Template, detail?: Detail): string {
  const note = standing(t)?.[2];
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
            'Muse saves your Space as a new draft version. Nothing changes for people using the template until Ohhana approves it.',
            `${MUSE} help me create a new version of my template ${reference(t)}.`,
          ),
        ]
      : []),
    ...(revision(t)?.address
      ? [
          dialog(
            'address-feedback',
            'Address feedback',
            'Muse reads Ohhana’s feedback, makes the changes with you, and saves the fix for you to submit for review.',
            `${MUSE} help me address the review feedback on my template ${reference(t)}.`,
          ),
        ]
      : []),
    ...t.versions.flatMap((v, j) => (submittable(t, v) ? [submitDialog(t, v, j)] : [])),
  ].join('');
  // What a creator checks first: what is live, where the newest work stands, and the link.
  const top = newest(t);
  const live = t.current_version && link ? t.current_version : undefined;
  const facts = [
    `<div><dt>Live version</dt><dd>${live ? `v${e(live)}` : 'None yet'}</dd></div>`,
    ...(top && top.version !== live
      ? [
          `<div><dt>Newest version</dt><dd>v${e(top.version)} · ${e(versionState(t, top)[0])}${date(top.submitted_at) ? ` · submitted ${date(top.submitted_at)}` : ''}</dd></div>`,
        ]
      : []),
    `<div class="manage-fact-link"><dt>Share link</dt><dd>${link ? `<span class="share-link"><a id="share-url" href="${e(link)}">${e(link.replace(/^https:\/\//, ''))}</a><button type="button" class="secondary" data-link="${e(link)}">Copy link</button></span><span class="micro" id="share-status" role="status" aria-live="polite"></span>` : t.visibility === 'taken_down' ? 'No longer works' : 'After approval'}</dd></div>`,
  ].join('');
  return `<article class="manage"><a class="back-link" href="/account">← Your submitted templates</a>
    <header class="manage-heading"><div class="title-line">${icon(t)}<h1>${e(t.title)}</h1>${pills(t)}</div>${tagline ? `<p class="manage-tagline">${e(tagline)}</p>` : ''}${note ? `<p class="visibility-note">${e(note)}</p>` : ''}${t.locked ? '<p class="visibility-note">Uploads locked after two rejections. Contact support to appeal.</p>' : ''}<dl class="manage-facts">${facts}</dl></header>
    ${feedback(t)}
    <div class="manage-layout"><div class="manage-main">
    <section class="detail-section"><h2>Versions</h2>${canStartVersion(t) ? '<button type="button" class="new-version" data-dialog="new-version"><span aria-hidden="true">+</span> New version</button>' : ''}${versions(t, detail)}</section>
    <section class="detail-section manage-gallery" id="manage-gallery" aria-label="Screenshots" aria-live="polite" data-keep="gallery">${gallery(t, shownVersion, hasOwn || !detail ? undefined : detail.screenshots)}</section>
    <section class="detail-section"><h2>Description</h2>${description ? `<p>${e(description)}</p>` : '<p class="micro">No description yet.</p>'}</section>
    <section class="detail-section about"><h2>How it helps</h2>${detail ? about || '<p class="micro">Nothing written yet.</p>' : '<p class="micro">Loading…</p>'}${detail && missing.length && open(t) ? `<p class="micro about-missing">Not written yet: ${e(missing.join(', '))}.</p>` : ''}</section>
    </div><aside class="manage-aside"><section><h2>Activity</h2><dl class="manage-stats"><div><dt>Downloads</dt><dd>${t.downloads === null ? '–' : t.downloads.toLocaleString('en-US')}</dd></div><div><dt>Uses</dt><dd>${t.installs.toLocaleString('en-US')}</dd></div>${date(t.updated_at) ? `<div><dt>Updated</dt><dd>${date(t.updated_at)}</dd></div>` : ''}</dl></section>
    </aside></div>
    <section class="danger-zone" aria-labelledby="delete-title"><div><h2 id="delete-title">Delete template</h2><p>Deleting your template will take it off the Ohhana platform, but users already using it will keep their local copy.</p></div><button type="button" class="danger" data-dialog="delete-template">Delete template</button></section>
    ${dialogs}${deleteDialog(t)}</article>`;
}
