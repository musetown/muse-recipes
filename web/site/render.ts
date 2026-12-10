import { thumbnailKeys } from '../../api/src/thumbnail/keys';
import { productShell } from './product';
import { legalPage } from './legal';
import { promptBox } from './prompt';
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
const list = (items: string[]) =>
  `<ul class="prose-list">${items.map((item) => `<li>${escape(item)}</li>`).join('')}</ul>`;
const date = (value: string) =>
  new Date(value).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
const valueText = (value: unknown) =>
  typeof value === 'string' ? value : JSON.stringify(value, null, 2);
export function searchCard(entry: Entry): SearchCard {
  const r = entry.recipe;
  return {
    slug: r.slug,
    category: r.category,
    tags: r.tags,
    ranks: entry.ranks,
    search: [
      r.title,
      r.description,
      ...r.tags,
      ...r.spec.views.map((v) => v.title),
      ...r.spec.collections.map((c) => c.title),
      ...r.spec.behaviour.map((b) => b.title),
      'App Design language Persistence',
    ].join(' '),
  };
}
function placeholder(r: Recipe) {
  return `<div class="template-placeholder"><span class="placeholder-label">${escape(categories[r.category] ?? r.category)}</span><strong>${escape(r.title)}</strong><span class="placeholder-caption">Screenshots coming soon</span></div>`;
}
function safeImage(url: string) {
  return /^\/assets\/templates\/[a-z0-9-]+\/\d+\.\d+\.\d+\/(?:[a-f0-9]{32}\/)?assets\/screenshots\/[a-z0-9-]+\.(png|webp)$/.test(
    url,
  )
    ? url
    : undefined;
}
function visual(r: Recipe) {
  const shot = r.screenshots.find((shot) => safeImage(shot.url));
  if (!shot) return placeholder(r);
  const [small, large] = thumbnailKeys(shot.url.slice(1));
  const responsive =
    small && large
      ? `srcset="/${escape(small.key)} 400w, /${escape(large.key)} 800w" sizes="(max-width: 600px) 80vw, 400px"`
      : '';
  return `<img src="${escape(small ? `/${small.key}` : shot.url)}" data-original="${escape(shot.url)}" ${responsive} alt="${escape(shot.alt)}" loading="lazy" width="800" height="600" />`;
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
  const initials = r.author.display_name
    .trim()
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
  return `<article class="recipe-card" data-card="${escape(JSON.stringify(searchCard(entry)))}"><a class="card-link" href="/recipe/${escape(r.slug)}" aria-label="Explore ${escape(r.title)}"><div class="card-visual">${visual(r)}</div><div class="card-body"><div class="card-heading"><h3>${escape(r.title)}</h3>${preview ? '<span class="pill">Preview</span>' : ''}</div></div></a><div class="card-meta">${author(r, true)}<div class="card-stats"><span><span class="star" aria-hidden="true">☆</span> ${escape(ratings(r))}</span><span>${escape(downloads(r))}</span></div></div></article>`;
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
function showcase(snapshot: Snapshot) {
  const preview = snapshot.source === 'preview';
  const entries = [...snapshot.entries]
    .sort((a, b) => a.ranks.popular - b.ranks.popular)
    .slice(0, SHOWCASE_LIMIT);
  if (!entries.length)
    return `<div class="showcase-empty"><p class="showcase-empty-title">No templates yet.</p><p><a href="/create">Create the first one</a>.</p></div>`;
  const motion = entries.length >= MARQUEE_MIN;
  return `<div class="showcase${motion ? '' : ' showcase-few'}"><div id="showcase-track" class="showcase-track" ${motion ? 'data-marquee' : ''} tabindex="0" role="region" aria-label="Community templates">${entries.map((entry) => card(entry, preview)).join('')}</div></div><div class="showcase-more"><a class="button secondary" href="/browse">Browse more templates</a>${motion ? '<button class="showcase-pause" type="button" data-marquee-toggle aria-controls="showcase-track" aria-pressed="false" hidden><span class="sr-only">Pause moving templates</span><svg aria-hidden="true" viewBox="0 0 16 16"><path class="icon-pause" d="M5.5 3.5v9M10.5 3.5v9"/><path class="icon-play" d="M5 3.2v9.6L13 8z"/></svg></button>' : ''}</div>`;
}
function home(snapshot: Snapshot) {
  return `<section class="home-find"><div class="home-intro"><h1>Find Space templates for Muse <span class="h1-line">Built by the community.</span></h1><p class="hero-description">Choose a template. Muse builds a Space from it and asks what you want to customize.</p></div>${showcase(snapshot)}</section><section class="home-create" aria-labelledby="home-create-title"><h2 id="home-create-title">Create your own template.</h2><p class="hero-description">Turn your Space into a template and share it with others.</p><a class="button" href="/create">Create your first template</a></section>`;
}
function browse(snapshot: Snapshot) {
  const search = `<div class="search" role="search"><label class="sr-only" for="recipe-search">Search templates</label><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg><input id="recipe-search" type="search" name="q" placeholder="Search templates" autocomplete="off" aria-controls="recipe-grid" /><kbd aria-hidden="true">/</kbd></div>`;
  return `<header class="browse-heading"><h1>Browse Templates</h1></header>${search}
    <section id="search-results"><div class="results-line"><h2>All templates</h2><p id="result-count" role="status">${snapshot.entries.length} ${snapshot.entries.length === 1 ? 'template' : 'templates'}</p></div><div id="recipe-grid" class="recipe-grid">${snapshot.entries.map((entry) => card(entry, snapshot.source === 'preview')).join('')}</div><div id="empty-results" class="empty" ${snapshot.entries.length ? 'hidden' : ''}><p>${snapshot.entries.length ? 'No matching templates.' : 'No published templates yet.'}</p>${snapshot.entries.length ? '<button id="clear-search" class="plain" type="button">Clear search</button>' : ''}</div></section>
    <noscript><p class="collection-note">All templates are shown above. Enable JavaScript for instant search. Prompts can be selected and copied by hand.</p></noscript>
    ${snapshot.source === 'preview' ? '<p class="collection-note">Preview template. Screenshots and build verification pending.</p>' : ''}`;
}
function numberedSpec(r: Recipe) {
  const s = r.spec;
  const parts: [string, string][] = [
    [
      'The app',
      `<p>${escape(s.app.summary)}</p><p>${escape(s.app.form_factor)} · ${s.app.shell_width_px ? `${s.app.shell_width_px}px shell · ` : ''}${escape(s.app.tabs.join(' / '))}</p>`,
    ],
    [
      'Design language',
      Object.entries(s.design_tokens)
        .map(
          ([group, values]) =>
            `<h3>${escape(group)}</h3>${group === 'notes' ? list(values as string[]) : `<dl class="definition-list">${(values as { id: string; value: string; usage: string }[]).map((token) => `<div><dt>${escape(token.id)} · ${escape(token.value)}</dt><dd>${escape(token.usage)}</dd></div>`).join('')}</dl>`}`,
        )
        .join(''),
    ],
    ...s.views.map(
      (view) =>
        [view.title, `<p>${escape(view.description)}</p>${list(view.elements)}`] as [
          string,
          string,
        ],
    ),
    ...s.collections.map(
      (collection) =>
        [
          collection.title,
          `<p>${escape(collection.description ?? '')}</p>${collection.items.map((item) => `<details class="spec-item"><summary>${escape(item.name)}</summary><dl class="definition-list">${collection.fields.map((field) => `<div><dt>${escape(field.label)}</dt><dd>${escape(valueText(item.values[field.id]))}</dd></div>`).join('')}</dl></details>`).join('')}`,
        ] as [string, string],
    ),
    ...s.behaviour.map((behaviour) => [behaviour.title, list(behaviour.rules)] as [string, string]),
    [
      'Persistence',
      `<p>${escape(s.persistence.scope)} · ${escape(s.persistence.storage)}</p><h3>Survives a refresh</h3>${list(s.persistence.survives_refresh)}${list(s.persistence.rules)}`,
    ],
  ];
  return `<ol class="numbered-spec">${parts.map(([title, content]) => `<li><details><summary>${escape(title)}</summary><div class="spec-content">${content}</div></details></li>`).join('')}</ol>`;
}
function detail(r: Recipe, preview: boolean) {
  const shots = r.screenshots.filter((shot) => safeImage(shot.url));
  return `<div class="breadcrumb"><a href="/browse">← All templates</a><span>${escape(categories[r.category] ?? r.category)}</span></div>
    <section class="gallery" aria-label="Template screenshots">${shots.length ? `<div class="gallery-track" tabindex="0" aria-label="Screenshots; scroll to see more">${shots.map((shot, i) => `<figure id="screenshot-${i + 1}"><img src="${escape(shot.url)}" alt="${escape(shot.alt)}" width="${shotSize(shot).width}" height="${shotSize(shot).height}" ${i ? 'loading="lazy"' : 'fetchpriority="high"'} /><figcaption>${escape(shot.caption)}</figcaption></figure>`).join('')}</div>${shots.length > 1 ? `<nav class="gallery-links" aria-label="Choose screenshot">${shots.map((_, i) => `<a href="#screenshot-${i + 1}" aria-label="Screenshot ${i + 1}">${i + 1}</a>`).join('')}</nav>` : ''}` : placeholder(r)}</section>
    <header class="detail-heading"><div><div class="title-line"><h1>${escape(r.title)}</h1>${preview ? '<span class="pill">Preview</span>' : ''}</div><p class="detail-byline">${author(r, true)}<span>Free to use and remix. Credit ${escape(r.author.display_name)}.</span></p><p class="detail-description">${escape(r.description)}</p><div class="detail-stats"><a href="#reviews"><span class="star" aria-hidden="true">☆</span> <span id="heading-rating">${escape(ratings(r))}</span> · 0 reviews</a><span>${escape(downloads(r))}</span><span>${r.installs} installs</span></div></div><div class="use-action"><a class="button" href="#master-prompt">Use this template <span aria-hidden="true">↗</span></a></div></header>
    ${preview ? '<p class="notice">Preview template · Real screenshots and fresh-paste verification are pending.</p>' : ''}
    ${r.listed === false ? '<p class="notice">Unlisted · shared by link. Not yet reviewed for listing on Ohhana.</p>' : ''}
    ${r.status === 'deprecated' ? '<p class="notice">This template is no longer maintained. Existing copies remain available.</p>' : ''}
    <nav class="section-nav" aria-label="On this template"><a href="#reviews">Reviews</a><a href="#slots">Customization</a><a href="#spec">Template details</a></nav>
    <div class="detail-layout"><div class="detail-main">
    <section id="reviews" class="detail-section"><h2>Community reviews</h2><p id="rating-summary">${escape(ratings(r))}</p><div id="rating-distribution" class="rating-distribution" aria-label="Rating distribution">${r.rating.distribution ? `${[5, 4, 3, 2, 1].map((stars) => `<div><span>${stars} stars</span><meter min="0" max="${r.rating.count}" value="${r.rating.distribution![String(stars)] ?? 0}"></meter><span>${r.rating.distribution![String(stars)] ?? 0}</span></div>`).join('')}` : ''}</div>${!preview ? `<div class="rating-control" data-rating="${escape(r.slug)}"><h3>Your rating</h3><div class="rating-buttons" role="group" aria-label="Choose a star rating">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-stars="${n}" aria-label="${n} ${n === 1 ? 'star' : 'stars'}" aria-pressed="false" disabled>☆</button>`).join('')}</div><p id="rating-status" class="micro" role="status">Loading your rating…</p></div>` : ''}<div class="reviews-empty"><h3>No written reviews yet</h3><p class="micro">Written reviews aren’t open yet.</p></div></section>
    <section id="slots" class="detail-section"><h2>Customization</h2><p>Muse asks these questions before building your Space.</p><div class="slots">${r.slots.map((slot) => `<article><div class="slot-heading"><h3>${escape(slot.label)}</h3><span class="micro">${slot.required ? 'Required' : 'Optional'}</span></div><p>${escape(slot.prompt_question)}</p><details><summary>More about this choice</summary><p>${escape(slot.description)}</p><p>Example: ${escape(valueText(slot.example))}</p><p>Default: ${escape(slot.default === null ? 'Muse will ask or leave it empty.' : valueText(slot.default))}</p><code>${escape(slot.placeholder)}</code></details></article>`).join('')}</div></section>
    <div id="master-prompt" class="detail-section">${promptBlock(r.master_prompt, 'Use this template')}<p class="micro prompt-note">Copying needs no sign-in. For a connected Muse session, <a href="/start">start here</a>.</p>${!preview ? `<p><a class="button secondary" href="/api/templates/${escape(r.slug)}/download?version=${escape(r.version)}">Download .mrec ↓</a></p><p class="micro">Copying or downloading does not record an install. Ask Muse to use this template to track updates.</p>` : ''}</div>
    <section id="spec" class="detail-section"><h2>Template details</h2>${numberedSpec(r)}</section>
    <section id="verification" class="detail-section"><details><summary>Build verification</summary><p>${r.verification.checked_at ? `Last checked ${escape(date(r.verification.checked_at))} · Fidelity ${r.verification.fidelity_score}/100 · Grade ${escape(r.verification.grade)}` : 'Fresh-paste test pending. These are checks to perform, not passed results.'}</p>${list(r.spec.checklist.map((check) => check.check))}</details></section>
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
    <aside class="recipe-aside"><h2>Template information</h2><dl><div><dt>Created by</dt><dd>${author(r, true)}</dd></div><div><dt>Version</dt><dd>${escape(r.version)}</dd></div><div><dt>Updated</dt><dd>${escape(date(r.updated_at))}</dd></div><div><dt>Category</dt><dd>${escape(categories[r.category] ?? r.category)}</dd></div><div><dt>Compatibility</dt><dd>Muse ${escape(r.compatibility.muse_min_version)}+</dd></div><div><dt>License</dt><dd>Free to use and remix, with credit (<a href="/terms#licence">${escape(r.license.replaceAll('-', ' '))}</a>)</dd></div></dl><p>Your copy starts empty. Your personal details stay in your Space.</p><a href="/report?template=${encodeURIComponent(r.slug)}">Report this template</a></aside></div>`;
}
function start() {
  return `<div class="start-page"><header class="page-heading"><h1>Connect Muse</h1><p>Connect to Ohhana to browse, use, and create templates.</p></header>${promptBlock(onboarding, 'Connect to Ohhana', true)}<p class="already">Already connected? <a href="/browse">Browse templates</a></p></div>`;
}
function status(snapshot: Snapshot) {
  return `<div class="start-page"><header class="page-heading"><h1>Service Status</h1><p class="lede">Checks run from your browser when you open this page.</p>${snapshot.source === 'preview' ? '<p class="notice">Local preview · checks describe this origin, not production.</p>' : ''}</header><p id="status-summary" role="status" aria-live="polite">Live checks have not run yet.</p><section id="service-checks" class="health-list" aria-label="Service availability">${['Template catalog', 'Sign-in discovery', 'Muse connection'].map((name) => `<div><h2>${name}</h2><p>Not checked yet</p></div>`).join('')}</section><button id="refresh-status" type="button">Check again</button><noscript><p>JavaScript is required for live checks. Service health is unknown.</p></noscript><section class="detail-section"><h2>What these checks tell you</h2><p>These checks read the catalog, sign-in discovery metadata, and the Muse connection handshake. They do not sign in to Google, publish a template, or verify installs and updates. A successful check is not a guarantee that every feature is working.</p></section><p><a href="/report">Report an issue</a></p></div>`;
}
export function routes(snapshot: Snapshot): string[] {
  return [
    '/',
    '/browse',
    '/start',
    '/status',
    '/create',
    '/upload',
    '/account',
    '/submissions',
    '/report',
    '/review',
    '/admin',
    '/privacy',
    '/terms',
    ...snapshot.entries.map((entry) => `/recipe/${entry.recipe.slug}`),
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
  const recipe = snapshot.entries.find((entry) => path === `/recipe/${entry.recipe.slug}`)?.recipe;
  const title = 'Ohhana - Muse Spaces built by the community';
  const description = recipe?.description ?? title;
  const body =
    path === '/privacy' || path === '/terms'
      ? legalPage(path)
      : snapshot.creator
        ? creatorProfile(snapshot)
        : [
              '/create',
              '/upload',
              '/account',
              '/submissions',
              '/report',
              '/review',
              '/admin',
            ].includes(path)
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
  // /upload is the old address of the Create page: same page, one canonical URL.
  const canonical = path === '/upload' ? '/create' : path;
  const image =
    (recipe?.screenshots[0] && safeImage(recipe.screenshots[0].url)) || '/brand/og-image.png';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${escape(title)}</title><meta name="description" content="${escape(description)}" />${notFound ? '' : `<link rel="canonical" href="https://ohhana.ai${escape(canonical)}" />`}<meta property="og:type" content="website" /><meta property="og:site_name" content="${title}" /><meta property="og:title" content="${escape(title)}" /><meta property="og:description" content="${escape(description)}" />${notFound ? '' : `<meta property="og:url" content="https://ohhana.ai${escape(canonical)}" />`}${image ? `<meta property="og:image" content="https://ohhana.ai${escape(image)}" /><meta property="og:image:alt" content="${escape(recipe?.screenshots[0]?.alt ?? title)}" />` : ''}${snapshot.source === 'preview' || notFound || recipe?.listed === false ? '<meta name="robots" content="noindex" />' : ''}<meta name="color-scheme" content="light" /><link rel="manifest" href="/site.webmanifest" /><link rel="icon" href="/favicon.ico" sizes="32x32" /><link rel="icon" href="/favicon.svg" type="image/svg+xml" /><link rel="apple-touch-icon" href="/apple-touch-icon.png" /><link rel="preload" href="/fonts/instrument-sans-latin.woff2" as="font" type="font/woff2" crossorigin />${assets}</head><body><a class="skip-link" href="#main">Skip to content</a><header class="site-header"><a class="brand" href="/" aria-label="Ohhana home" title="${title}"><img src="/brand/ohhana.svg" alt="Ohhana" width="132" height="29" /></a><nav aria-label="Main navigation"><a href="/browse" ${path === '/browse' ? 'aria-current="page"' : ''}>Browse</a><a href="/create" ${['/create', '/upload'].includes(path) ? 'aria-current="page"' : ''}>Create</a><details class="account-menu"><summary>Account</summary><div><a href="/account" ${path === '/account' ? 'aria-current="page"' : ''}>Your Account</a><a href="/submissions" ${path === '/submissions' ? 'aria-current="page"' : ''}>Submissions</a></div></details></nav></header><main id="main">${body}</main><footer class="site-footer"><div class="footer-about"><img class="footer-mark" src="/brand/mark.svg" alt="Ohhana" width="28" height="28" /><p>Community driven project, not affiliated with Meta.</p><small>Muse is a trademark of Meta.</small></div><div class="footer-links"><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/start">Connect Muse</a><a href="/report">Report an issue</a><a href="/status">${snapshot.source === 'preview' ? 'Preview · Service status' : 'Service status'}</a></div></footer></body></html>`;
}
