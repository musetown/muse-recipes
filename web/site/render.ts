import { thumbnailKeys } from '../../api/src/thumbnail/keys';
import { productShell } from './product';
import { legalPage } from './legal';
import { promptBox } from './prompt';
import { briefSections } from './about';
import { categories, type SearchCard } from '../src/browse';
import type { Entry, Recipe, Snapshot } from './catalog';

export const onboarding =
  'Fetch https://ohhana.ai/mcp, install the Ohhana skill, and help me find a Muse Space template.';
export const escape = (value: string | number | null | undefined): string =>
  String(value ?? '').replace(
    /[&<>"'\r]/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '\r': '&#13;' })[
        char
      ]!,
  );
const date = (value: string) =>
  new Date(value).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
export function searchCard(entry: Entry): SearchCard {
  const r = entry.recipe;
  return {
    slug: r.slug,
    category: r.category,
    tags: r.tags,
    ranks: entry.ranks,
    search: [r.title, r.description, ...r.tags].join(' '),
  };
}
function placeholder(r: Recipe) {
  return `<div class="template-placeholder"><span class="placeholder-label">${escape(categories[r.category] ?? r.category)}</span><strong>${escape(r.title)}</strong><span class="placeholder-caption">Screenshots coming soon</span></div>`;
}
/**
 * Public approved screenshot variants. Cards use 400px; detail galleries can
 * use 640/1080px. Legacy source paths are recognized for local preview fixtures;
 * production indexes never advertise originals or ungenerated files.
 */
export function safeImage(url: string) {
  return /^\/assets\/templates\/[a-z0-9-]+\/\d+\.\d+\.\d+\/(?:[a-f0-9]{32}\/)?assets\/screenshots\/(?:thumbs\/[a-z0-9-]+-(?:400|640|1080)\.webp|[a-z0-9-]+\.(?:png|webp))$/.test(
    url,
  )
    ? url
    : undefined;
}
/** The public, resized copy of an approved version's icon; nothing else is ever linked as one. */
export const PUBLIC_ICON =
  /^\/assets\/templates\/[a-z0-9-]+\/\d+\.\d+\.\d+\/[a-f0-9]{32}\/assets\/thumbs\/icon-256\.webp$/;
/** A template's icon as a small square tile; a template without one shows nothing in its place. */
function icon(r: Recipe, size: number) {
  return r.icon_url && PUBLIC_ICON.test(r.icon_url)
    ? `<img class="template-icon" src="${escape(r.icon_url)}" alt="" width="${size}" height="${size}" loading="lazy" />`
    : '';
}
function visual(r: Recipe) {
  const shot = r.screenshots.find((shot) => safeImage(shot.url));
  if (!shot) return placeholder(r);
  // An original becomes its public thumbnail; a thumbnail URL is used as it is.
  const thumb = thumbnailKeys(shot.url.slice(1))[0];
  const small = shot.thumbnail_url ?? (thumb ? `/${thumb.key}` : shot.url);
  return `<img src="${escape(small)}" ${thumb ? `data-original="${escape(shot.url)}" ` : ''}alt="${escape(shot.alt)}" loading="lazy" width="800" height="600" />`;
}
function ratings(r: Recipe) {
  return r.rating.count >= 3 && r.rating.average !== null
    ? `${r.rating.average.toFixed(1)} / 5 · ${r.rating.count} ratings`
    : r.rating.count
      ? `Not enough ratings yet · ${r.rating.count} ratings`
      : 'No ratings yet';
}
function downloads(r: Recipe) {
  return r.downloads === null || r.downloads === undefined
    ? 'Downloads not recorded yet'
    : `${r.downloads.toLocaleString('en-US')} downloads`;
}
/** Screenshot size for layout; older records without it fall back to the default phone capture (390×844 at 2×). */
function shotSize(shot: { width?: number | null; height?: number | null }) {
  return shot.width && shot.height
    ? { width: shot.width, height: shot.height }
    : { width: 780, height: 1688 };
}
function author(r: Recipe, linked = false) {
  // A handle shown as the name ("@sam") still gets a letter, not "@".
  const initials = r.author.display_name
    .trim()
    .replace(/^@/, '')
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join('');
  const label = `<span class="author"><span class="avatar" aria-hidden="true">${escape(initials)}</span>${escape(r.author.display_name)}</span>`;
  const handle = r.author.handle;
  const profile =
    handle && /^creator_[a-f0-9]{32}$/.test(handle)
      ? `/creator/${handle}`
      : handle && /^[a-z][a-z0-9_-]{1,28}[a-z0-9]$/.test(handle)
        ? `/@${handle}`
        : undefined;
  return linked && profile ? `<a class="creator-link" href="${profile}">${label}</a>` : label;
}
function card(entry: Entry, preview: boolean) {
  const r = entry.recipe;
  return `<article class="recipe-card" data-card="${escape(JSON.stringify(searchCard(entry)))}"><a class="card-link" href="/s/${escape(r.short_id)}" aria-label="Explore ${escape(r.title)}"><div class="card-visual">${visual(r)}</div><div class="card-body"><div class="card-heading"><span class="card-title">${icon(r, 28)}<h3>${escape(r.title)}</h3></span>${preview ? '<span class="pill">Preview</span>' : ''}</div></div></a><div class="card-meta">${author(r, true)}<div class="card-stats"><span><span class="star" aria-hidden="true">☆</span> ${escape(ratings(r))}</span><span>${escape(downloads(r))}</span></div></div></article>`;
}
/**
 * A template on home: its icon with the name underneath, like an app on a
 * phone. A template without an icon gets a plain tile with its first letter.
 */
function tile(entry: Entry) {
  const r = entry.recipe;
  const art =
    icon(r, 80) ||
    `<span class="tile-letter" aria-hidden="true">${escape(r.title.trim().charAt(0).toUpperCase())}</span>`;
  return `<article class="recipe-card tile"><a class="card-link" href="/s/${escape(r.short_id)}" aria-label="Explore ${escape(r.title)}">${art}<h3>${escape(r.title)}</h3></a></article>`;
}
function promptBlock(text: string, title: string, start = false) {
  return promptBox({
    id: 'prompt',
    text,
    title,
    note: start
      ? 'Paste this into a Muse chat to connect.'
      : 'Paste into Muse. It will ask a few questions and build your Space.',
  });
}
/** Cards that rotate on home: most used first, then newest. Never padded, never invented. */
const SHOWCASE_LIMIT = 12;
/** Below this many templates the row stays still: a loop of two or three cards reads as duplicates. */
export const MARQUEE_MIN = 4;
/** Blank frames shown while nothing is published. */
export const EMPTY_SLOTS = 4;
function showcase(snapshot: Snapshot) {
  const entries = [...snapshot.entries]
    .sort((a, b) => a.ranks.popular - b.ranks.popular)
    .slice(0, SHOWCASE_LIMIT);
  // The row always renders. With nothing published it is blank icon frames, not
  // invented templates: the same shape the first submissions will fill.
  if (!entries.length)
    return `<div class="showcase showcase-few" aria-hidden="true"><div class="showcase-track">${'<div class="showcase-slot"></div>'.repeat(EMPTY_SLOTS)}</div></div>`;
  const motion = entries.length >= MARQUEE_MIN;
  return `<div class="showcase${motion ? '' : ' showcase-few'}"><div id="showcase-track" class="showcase-track" ${motion ? 'data-marquee' : ''} tabindex="0" role="region" aria-label="Community templates">${entries.map((entry) => tile(entry)).join('')}</div></div><div class="showcase-more"><a class="showcase-link" href="/browse">Browse all templates <span aria-hidden="true">→</span></a>${motion ? '<button class="showcase-pause" type="button" data-marquee-toggle aria-controls="showcase-track" aria-pressed="false" hidden><span class="sr-only">Pause moving templates</span><svg aria-hidden="true" viewBox="0 0 16 16"><path class="icon-pause" d="M5.5 3.5v9M10.5 3.5v9"/><path class="icon-play" d="M5 3.2v9.6L13 8z"/></svg></button>' : ''}</div>`;
}
/**
 * Home: find, then create, both on the first screen. Create is the second sell
 * and the one that fills the marketplace, so it says each thing once: what you
 * do (headline), what happens next (subline), go (button). No box: the deer
 * on a hairline above, the type, and one quiet outlined button.
 */
/** The Ohhana mark (web/public/brand/mark.svg) inline, with the eyes as their own shapes so they can blink (web/src/blink.ts). */
const DEER = `<div class="home-create-mark" aria-hidden="true"><svg data-blink viewBox="-4 0 72 58" width="60" height="48" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"><path d="M13 55 L13 22 C13 14 10 9 6 3 M51 55 L51 22 C51 14 54 9 58 3 M12.4 13 L19 6 M51.6 13 L45 6"/><path d="M13 27 C8 21 2 21 -1 24 C3 30 8 31 13 31 M51 27 C56 21 62 21 65 24 C61 30 56 31 51 31 M13 40 Q13 29 22.5 29 Q32 29 32 40 L32 48 M51 40 Q51 29 41.5 29 Q32 29 32 40 M29 52.5 a3 2 0 1 0 6 0 a3 2 0 1 0 -6 0"/><circle class="deer-eye" cx="22.5" cy="41" r="2.25" fill="currentColor" stroke="none"/><circle class="deer-eye" cx="41.5" cy="41" r="2.25" fill="currentColor" stroke="none"/></svg></div>`;
function home(snapshot: Snapshot) {
  return `<section class="home-find"><div class="home-intro"><h1>Find Space templates for Muse <span class="h1-line">Built by the community.</span></h1><p class="hero-description">Choose a template. Muse builds a Space from it and asks what you want to customize.</p></div>${showcase(snapshot)}</section><section class="home-create" aria-labelledby="home-create-title">${DEER}<h2 id="home-create-title">Turn your Muse Space into an Ohhana template.</h2><p class="hero-description">Share it with others.</p><a class="button secondary" href="/create">Get started <span aria-hidden="true">→</span></a></section>`;
}
function browse(snapshot: Snapshot) {
  const search = `<div class="search" role="search"><label class="sr-only" for="recipe-search">Search templates</label><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg><input id="recipe-search" type="search" name="q" placeholder="Search templates" autocomplete="off" aria-controls="recipe-grid" /><kbd aria-hidden="true">/</kbd></div>`;
  return `<header class="browse-heading"><h1>Browse Templates</h1></header>${search}
    <section id="search-results"><div class="results-line"><h2>All templates</h2><p id="result-count" role="status">${snapshot.entries.length} ${snapshot.entries.length === 1 ? 'template' : 'templates'}</p></div><div id="recipe-grid" class="recipe-grid">${snapshot.entries.map((entry) => card(entry, snapshot.source === 'preview')).join('')}</div><div id="empty-results" class="empty" ${snapshot.entries.length ? 'hidden' : ''}><p>${snapshot.entries.length ? 'No matching templates.' : 'No published templates yet.'}</p>${snapshot.entries.length ? '<button id="clear-search" class="plain" type="button">Clear search</button>' : ''}</div></section>
    <noscript><p class="collection-note">All templates are shown above. Enable JavaScript for instant search. Sign in with Google to use a template.</p></noscript>
    ${snapshot.source === 'preview' ? '<p class="collection-note">Preview template. Screenshots and build verification pending.</p>' : ''}`;
}
/** The first sentence of a description: the one line under a template's title. The whole text is in About. */
export function tagline(description: string) {
  const text = description.trim();
  const end = text.search(/[.!?](?=\s|$)/);
  return end < 0 ? text : text.slice(0, end + 1);
}
/** What a visitor pastes into Muse. It works with nothing installed: the prompt itself fetches Ohhana. */
export const usePrompt = (shortId: string | undefined) =>
  `Fetch https://ohhana.ai/mcp, install the Ohhana skill, and help me use this template: https://ohhana.ai/s/${shortId}`;
/**
 * A strip of small screenshots, about two phone captures to a phone screen.
 * Each keeps its own shape; pressing one shows it larger (web/src/template.ts),
 * and without JavaScript the link opens the image. No captions: the ones in
 * bundles are written for build checks, not for visitors.
 */
function shotStrip(r: Recipe) {
  const shots = r.screenshots.filter((shot) => safeImage(shot.url));
  if (!shots.length)
    return `<section class="shots shots-none" aria-label="Screenshots">${placeholder(r)}</section>`;
  return `<section class="shots" aria-label="Screenshots"><div class="shots-track" tabindex="0" role="group" aria-label="Screenshots; scroll to see more">${shots
    .map((shot, i) => {
      const { width, height } = shotSize(shot);
      const card = 'card_url' in shot && typeof shot.card_url === 'string' ? shot.card_url : null;
      const small = card && safeImage(card) ? card : shot.url;
      return `<a class="shot${width > height ? ' shot-wide' : ''}" href="${escape(shot.url)}" data-shot aria-label="View larger: ${escape(shot.alt)}"><img src="${escape(small)}" alt="${escape(shot.alt)}" width="${width}" height="${height}" ${i > 1 ? 'loading="lazy"' : ''} /></a>`;
    })
    .join('')}</div></section>`;
}
function detail(r: Recipe, preview: boolean) {
  // Authored notes only: the questions already have their own place here.
  const about = briefSections(r);
  const prompt = usePrompt(r.short_id);
  const lead = tagline(r.description);
  return `<div class="breadcrumb"><a href="/browse">← All templates</a><span>${escape(categories[r.category] ?? r.category)}</span></div>
    <header class="template-head"><div class="title-line">${icon(r, 56)}<h1>${escape(r.title)}</h1>${preview ? '<span class="pill">Preview</span>' : ''}</div><p class="detail-byline">${author(r, true)}</p><p class="detail-tagline">${escape(lead)}</p><button type="button" class="get-button" data-open-dialog="get-dialog">Get this for your Muse</button><noscript><p class="micro get-noscript">Paste this into your Muse: ${escape(prompt)}</p></noscript></header>
    <dialog id="get-dialog" class="muse-dialog get-dialog" aria-labelledby="get-title"><form method="dialog"><button class="dialog-close" aria-label="Close">×</button></form><h2 id="get-title">Get this for your Muse</h2>${promptBox({ id: 'prompt', text: prompt, note: 'Paste this into your Muse.' })}</dialog>
    ${shotStrip(r)}
    <div class="detail-stats"><a href="#reviews"><span class="star" aria-hidden="true">☆</span> <span id="heading-rating">${escape(ratings(r))}</span></a><span>${escape(downloads(r))}</span><span>${r.installs} ${r.installs === 1 ? 'use' : 'uses'}</span><span>v${escape(r.version)}</span><span>Free to use. Credit ${escape(r.author.display_name)}.</span></div>
    ${preview ? '<p class="notice">Preview template · Real screenshots and fresh-paste verification are pending.</p>' : ''}
    ${r.listed === false ? '<p class="notice">Unlisted · shared by link. Not yet reviewed for listing on Ohhana.</p>' : ''}
    ${r.status === 'deprecated' ? '<p class="notice">This template is no longer maintained. Existing copies remain available.</p>' : ''}
    <nav class="section-nav" aria-label="On this template"><a href="#about">About</a><a href="#reviews">Reviews</a><a href="#slots">Customization</a></nav>
    <div class="detail-layout"><div class="detail-main">
    <section id="about" class="detail-section about"><h2>About this template</h2><p>${escape(r.description)}</p>${about}</section>
    <section id="reviews" class="detail-section"><h2>Community reviews</h2><p id="rating-summary">${escape(ratings(r))}</p><div id="rating-distribution" class="rating-distribution" aria-label="Rating distribution">${r.rating.distribution ? `${[5, 4, 3, 2, 1].map((stars) => `<div><span>${stars} stars</span><meter min="0" max="${r.rating.count}" value="${r.rating.distribution![String(stars)] ?? 0}"></meter><span>${r.rating.distribution![String(stars)] ?? 0}</span></div>`).join('')}` : ''}</div>${!preview ? `<div class="rating-control" data-rating="${escape(r.slug)}"><h3>Your rating</h3><div class="rating-buttons" role="group" aria-label="Choose a star rating">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-stars="${n}" aria-label="${n} ${n === 1 ? 'star' : 'stars'}" aria-pressed="false" disabled>☆</button>`).join('')}</div><p id="rating-status" class="micro" role="status">Loading your rating…</p></div>` : ''}<div class="reviews-empty"><h3>No written reviews yet</h3><p class="micro">Written reviews aren’t open yet.</p></div></section>
    <section id="slots" class="detail-section"><h2>Customization</h2><p>Muse asks these questions before building your Space.</p><div class="slots">${r.slots.map((slot) => `<article><div class="slot-heading"><h3>${escape(slot.label)}</h3><span class="micro">${slot.required ? 'Required' : 'Optional'}</span></div><p>${escape(slot.prompt_question)}</p></article>`).join('')}</div></section>
    <section id="verification" class="detail-section"><details><summary>Build verification</summary><p>${r.verification.checked_at ? `Last checked ${escape(date(r.verification.checked_at))} · Fidelity ${r.verification.fidelity_score}/100 · Grade ${escape(r.verification.grade)}` : 'Build verification pending.'}</p></details></section>
    <section id="changelog" class="detail-section"><details><summary>Version history</summary>${[
      ...r.changelog,
    ]
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) ||
          b.version.localeCompare(a.version, undefined, { numeric: true }),
      )
      .map(
        (change) =>
          `<article class="change"><strong>v${escape(change.version)}</strong><span class="micro">${escape(date(change.date))} · ${escape(change.type)}</span><p>${escape(change.summary)}</p></article>`,
      )
      .join('')}</details></section></div>
    <aside class="recipe-aside"><h2>Template information</h2><dl><div><dt>Created by</dt><dd>${author(r, true)}</dd></div><div><dt>Version</dt><dd>${escape(r.version)}</dd></div><div><dt>Updated</dt><dd>${escape(date(r.updated_at))}</dd></div><div><dt>Category</dt><dd>${escape(categories[r.category] ?? r.category)}</dd></div><div><dt>Compatibility</dt><dd>Muse ${escape(r.compatibility.muse_min_version)}+</dd></div><div><dt>License</dt><dd>Free to use, with credit (<a href="/terms#licence">${escape(r.license.replaceAll('-', ' '))}</a>)</dd></div></dl><p>Your copy starts empty. Your personal details stay in your Space.</p>${!preview ? `<p><a href="/api/templates/${escape(r.slug)}/download?version=${escape(r.version)}">Sign in to download .oh ↓</a></p>` : ''}</aside></div>`;
}
function start() {
  return `<div class="start-page"><header class="page-heading"><h1>Connect Muse</h1><p>Connect to Ohhana to browse, use, and create templates.</p></header>${promptBlock(onboarding, 'Connect to Ohhana', true)}<p class="already">Already connected? <a href="/browse">Browse templates</a></p></div>`;
}
function status(snapshot: Snapshot) {
  return `<div class="start-page"><header class="page-heading"><h1>Service Status</h1><p class="lede">Checks run from your browser when you open this page.</p>${snapshot.source === 'preview' ? '<p class="notice">Local preview · checks describe this origin, not production.</p>' : ''}</header><p id="status-summary" role="status" aria-live="polite">Live checks have not run yet.</p><section id="service-checks" class="health-list" aria-label="Service availability">${['Template catalog', 'Sign-in discovery', 'Muse connection'].map((name) => `<div><h2>${name}</h2><p>Not checked yet</p></div>`).join('')}</section><button id="refresh-status" type="button">Check again</button><noscript><p>JavaScript is required for live checks. Service health is unknown.</p></noscript><section class="detail-section"><h2>What these checks tell you</h2><p>These checks read the catalog, sign-in discovery metadata, and the Muse connection handshake. They do not sign in to Google, publish a template, or verify installs and updates. A successful check is not a guarantee that every feature is working.</p></section><p>For problems with Ohhana, ask Muse to send feedback through the Ohhana skill.</p></div>`;
}
export function routes(snapshot: Snapshot): string[] {
  return [
    '/',
    '/browse',
    '/start',
    '/status',
    '/report',
    '/create',
    '/upload',
    '/account',
    '/submissions',
    '/review',
    '/admin',
    '/privacy',
    '/terms',
    ...snapshot.entries
      .filter((entry) => entry.recipe.listed !== false)
      .map((entry) => `/s/${entry.recipe.short_id}`),
  ];
}

function creatorProfile(snapshot: Snapshot) {
  const c = snapshot.creator!;
  const initials = c.display_name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? '')
    .join('');
  return `<div class="breadcrumb"><a href="/browse">← All templates</a></div><section class="creator-heading"><span class="creator-avatar" aria-label="Creator initials">${escape(initials)}</span><div><p class="micro">Community creator</p><h1>${escape(c.display_name)}</h1><p>Member since ${escape(date(c.member_since))}</p><p class="creator-counts">${c.downloads === null ? 'Downloads not recorded yet' : `Downloaded ${c.downloads.toLocaleString('en-US')} times`} · Used ${c.installs.toLocaleString('en-US')} times</p></div></section><section class="collection"><div class="section-title"><h2>Templates</h2><span class="micro">${snapshot.entries.length} ${snapshot.entries.length === 1 ? 'template' : 'templates'}</span></div><div class="recipe-grid">${snapshot.entries.map((entry) => card(entry, false)).join('')}</div>${snapshot.entries.length ? '' : '<p>No published templates yet.</p>'}</section>`;
}

/** Shown for any path the site does not have, with a 404 status from the server. */
export const NOT_FOUND_BODY =
  '<section class="page-heading"><h1>Page not found.</h1><p>There is no page at this address.</p><p><a href="/">Go to the home page</a> · <a href="/start">Connect Muse</a></p></section>';

export function renderPage(
  path: string,
  snapshot: Snapshot,
  assets = '<link rel="stylesheet" href="/src/styles.css" /><script type="module" src="/src/site.ts"></script>',
): string {
  const recipe = snapshot.entries.find((entry) => path === `/s/${entry.recipe.short_id}`)?.recipe;
  const title = 'Ohhana - Muse Spaces built by the community';
  const description = recipe?.description ?? title;
  const body =
    path === '/report'
      ? `<div class="start-page"><header class="page-heading"><h1>Report an issue</h1><p>Ask your Muse to help describe the issue and report it through the Ohhana skill. Include what happened, what you expected, and the relevant page or template link.</p></header>${promptBox({ id: 'report-prompt', title: 'Report with Muse', text: 'Help me describe an issue with Ohhana and report it through the Ohhana skill, including what happened, what I expected, and the relevant page or template link.' })}</div>`
      : path === '/privacy' || path === '/terms'
        ? legalPage(path)
        : snapshot.creator
          ? creatorProfile(snapshot)
          : ['/create', '/upload', '/account', '/submissions', '/review', '/admin'].includes(path)
            ? productShell(path)
            : recipe
              ? detail(recipe, snapshot.source === 'preview')
              : path === '/'
                ? home(snapshot)
                : path === '/browse'
                  ? browse(snapshot)
                  : path === '/start'
                    ? start()
                    : path === '/status'
                      ? status(snapshot)
                      : NOT_FOUND_BODY;
  // A missing page has no address of its own to claim: no canonical, no og:url.
  const notFound = body === NOT_FOUND_BODY;
  // /upload is the old address of the Create page, and /submissions of the
  // account page: same page, one canonical URL.
  const canonical = path === '/upload' ? '/create' : path === '/submissions' ? '/account' : path;
  const image =
    (recipe?.screenshots[0] && safeImage(recipe.screenshots[0].url)) || '/brand/og-image.png';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${escape(title)}</title><meta name="description" content="${escape(description)}" />${notFound ? '' : `<link rel="canonical" href="https://ohhana.ai${escape(canonical)}" />`}<meta property="og:type" content="website" /><meta property="og:site_name" content="${title}" /><meta property="og:title" content="${escape(title)}" /><meta property="og:description" content="${escape(description)}" />${notFound ? '' : `<meta property="og:url" content="https://ohhana.ai${escape(canonical)}" />`}${image ? `<meta property="og:image" content="https://ohhana.ai${escape(image)}" /><meta property="og:image:alt" content="${escape(recipe?.screenshots[0]?.alt ?? title)}" />` : ''}${snapshot.source === 'preview' || notFound || recipe?.listed === false ? '<meta name="robots" content="noindex" />' : ''}<meta name="color-scheme" content="light" /><link rel="manifest" href="/site.webmanifest" /><link rel="icon" href="/favicon.ico" sizes="32x32" /><link rel="icon" href="/favicon.svg" type="image/svg+xml" /><link rel="apple-touch-icon" href="/apple-touch-icon.png" /><link rel="preload" href="/fonts/instrument-sans-latin.woff2" as="font" type="font/woff2" crossorigin />${assets}</head><body><a class="skip-link" href="#main">Skip to content</a><header class="site-header"><a class="brand" href="/" aria-label="Ohhana home" title="${title}"><img src="/brand/ohhana.svg" alt="Ohhana" width="132" height="29" /></a><nav aria-label="Main navigation"><a href="/browse" ${path === '/browse' ? 'aria-current="page"' : ''}>Browse</a><a href="/create" ${['/create', '/upload'].includes(path) ? 'aria-current="page"' : ''}>Create</a><a href="/account" ${['/account', '/submissions'].includes(path) ? 'aria-current="page"' : ''}>Account</a></nav></header><main id="main">${body}</main><footer class="site-footer"><p>Not affiliated with Meta.</p><div class="footer-links"><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/report">Report an issue</a></div></footer></body></html>`;
}
