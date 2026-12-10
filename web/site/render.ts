import { thumbnailKeys } from '../../api/src/thumbnail/keys';
import { productShell } from './product';
import { contributionPrompt } from './contribute';
import { categories, type SearchCard } from '../src/browse';
import type { Entry, Recipe, Snapshot } from './catalog';

export const onboarding =
  "Connect to Muse Recipes so I can browse, install, and update Space templates.\nMCP server: `https://muse-recipes.com/mcp`\nConnect to it now using OAuth sign-in (Google), then confirm who I'm signed in as, and tell me what template commands I can use.";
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
function author(r: Recipe, linked = false) {
  const initials = r.author.display_name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join('');
  const label = `<span class="author"><span class="avatar" aria-hidden="true">${escape(initials)}</span>${escape(r.author.display_name)}</span>`;
  return linked && r.author.handle && /^creator_[a-f0-9]{32}$/.test(r.author.handle)
    ? `<a class="creator-link" href="/creator/${r.author.handle}">${label}</a>`
    : label;
}
function card(entry: Entry, preview: boolean) {
  const r = entry.recipe;
  return `<article class="recipe-card" data-card="${escape(JSON.stringify(searchCard(entry)))}"><a class="card-link" href="/recipe/${escape(r.slug)}" aria-label="Explore ${escape(r.title)}"><div class="card-visual">${visual(r)}</div><div class="card-body"><div class="card-heading"><h3>${escape(r.title)}</h3>${preview ? '<span class="pill">Preview</span>' : ''}</div><p class="card-description">${escape(r.description)}</p></div></a><div class="card-meta">${author(r, true)}<div class="card-stats"><span><span class="star" aria-hidden="true">☆</span> ${escape(ratings(r))}</span><span>${escape(downloads(r))}</span></div></div></article>`;
}
function promptBlock(text: string, title: string, start = false) {
  return `<section class="prompt-card" aria-labelledby="prompt-title"><div class="prompt-toolbar"><h2 id="prompt-title">${title}</h2><button type="button" data-copy="prompt">Copy prompt</button></div><p id="copy-status" class="copy-status" role="status" aria-live="polite">${start ? 'Paste this into a Muse chat to connect.' : 'Paste into Muse. It will ask a few questions and build your Space.'}</p><pre id="prompt" tabindex="0" data-prompt="${escape(text)}">${escape(text)}</pre><noscript><p>Select the prompt above and copy it manually.</p></noscript></section>`;
}
function shelf(id: string, title: string, description: string, entries: Entry[], preview: boolean) {
  return `<section class="template-shelf" aria-labelledby="${id}-title"><div class="shelf-heading"><div><h2 id="${id}-title">${escape(title)}</h2><p>${escape(description)}</p></div><div class="shelf-controls" data-carousel-controls="${id}" hidden><button type="button" data-step="-1" aria-controls="${id}" aria-label="Previous templates: ${escape(title)}">←</button><button type="button" data-step="1" aria-controls="${id}" aria-label="Next templates: ${escape(title)}">→</button></div></div><div id="${id}" class="template-carousel" data-carousel tabindex="0" aria-label="${escape(title)} templates">${entries.map((entry) => card(entry, preview)).join('')}</div></section>`;
}
function discovery(snapshot: Snapshot) {
  const entries = snapshot.entries,
    preview = snapshot.source === 'preview';
  if (!entries.length)
    return `<section class="collection-empty"><p class="eyebrow">The collection starts with us</p><h2>Your Space could be<br />someone’s starting point.</h2><p>No published templates yet. Share something you’ve made<br class="desktop-break" /> and help this community take shape.</p><a class="text-link" href="/upload">Be one of the first to contribute <span aria-hidden="true">↗</span></a></section>`;
  const recent = [...entries].sort((a, b) => a.ranks.newest - b.ranks.newest).slice(0, 8);
  let html = shelf(
    'recent-templates',
    preview ? 'A first look' : 'Fresh from the community',
    preview
      ? 'Our first template is in preview. Screenshots and build verification are still to come.'
      : 'New starting points, shared by the people who made them.',
    recent,
    preview,
  );
  const popular = entries
    .filter((e) => e.recipe.installs > 0)
    .sort((a, b) => a.ranks.popular - b.ranks.popular)
    .slice(0, 8);
  if (popular.length >= 3)
    html += shelf(
      'popular-templates',
      'Finding a home in Muse',
      'Templates the community is making their own.',
      popular,
      preview,
    );
  const groups = [...new Set(entries.map((e) => e.recipe.category))]
    .map((category) => ({
      category,
      entries: entries.filter((e) => e.recipe.category === category),
    }))
    .filter((group) => group.entries.length >= 2);
  if (groups.length >= 2)
    for (const group of groups.slice(0, 3))
      html += shelf(
        `category-${group.category}`,
        categories[group.category] ?? group.category,
        'A little inspiration for your next Space.',
        group.entries.slice(0, 8),
        preview,
      );
  return html;
}
function browse(snapshot: Snapshot, home = false) {
  const search = `<div class="search" role="search"><label class="sr-only" for="recipe-search">Search templates</label><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg><input id="recipe-search" type="search" name="q" placeholder="Find a template for your next Space" autocomplete="off" aria-controls="recipe-grid" /><kbd aria-hidden="true">/</kbd></div>`;
  return `${home ? `<section class="discovery-hero"><div class="discovery-intro"><p class="eyebrow">Spaces worth sharing</p><h1>Your next great Space<br />starts here.</h1><p class="hero-description">Discover templates made by the Muse community.<br class="desktop-break" /> Find one you love. Make it yours.</p>${search}</div><aside class="hero-contribute"><h2>Made a Space you love?</h2><p>Share it with the community. Just ask Muse.</p>${contributionPrompt()}<a class="text-link" href="/upload">How to contribute <span aria-hidden="true">↗</span></a></aside></section>` : `<header class="browse-heading"><div><p class="eyebrow">Made by the community</p><h1>Find your next Space.</h1></div><a class="text-link" href="/upload">Contribute a template <span aria-hidden="true">↗</span></a></header>${search}`}
    ${home ? `<div id="discovery-shelves">${discovery(snapshot)}</div>` : ''}
    <section id="search-results" ${home ? 'hidden' : ''}><div class="results-line"><h2>${home ? 'Search results' : 'All templates'}</h2><p id="result-count" role="status">${snapshot.entries.length} ${snapshot.entries.length === 1 ? 'template' : 'templates'}</p></div><div id="recipe-grid" class="recipe-grid">${snapshot.entries.map((entry) => card(entry, snapshot.source === 'preview')).join('')}</div><div id="empty-results" class="empty" ${snapshot.entries.length ? 'hidden' : ''}><h2>${snapshot.entries.length ? 'No matching templates.' : 'No published templates yet.'}</h2><p>${snapshot.entries.length ? 'Try another search, or explore the collection.' : 'The collection is just getting started. Yours could be the first.'}</p><button id="clear-search" class="plain" type="button">Clear search</button><a class="text-link" href="/upload">Share a Space ↗</a></div></section>
    <noscript><p class="collection-note">${home ? '<a href="/browse">Browse all templates</a>.' : 'All templates are shown above.'} Enable JavaScript for instant search. Prompts can be selected and copied by hand.</p></noscript>
    ${!home && snapshot.source === 'preview' ? '<p class="collection-note">Our first community template is in preview. Screenshots and build verification are still to come.</p>' : ''}`;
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
    <section class="gallery" aria-label="Template screenshots">${shots.length ? `<div class="gallery-track" tabindex="0" aria-label="Screenshots; scroll to see more">${shots.map((shot, i) => `<figure id="screenshot-${i + 1}"><img src="${escape(shot.url)}" alt="${escape(shot.alt)}" width="800" height="600" ${i ? 'loading="lazy"' : 'fetchpriority="high"'} /><figcaption>${escape(shot.caption)}</figcaption></figure>`).join('')}</div>${shots.length > 1 ? `<nav class="gallery-links" aria-label="Choose screenshot">${shots.map((_, i) => `<a href="#screenshot-${i + 1}" aria-label="Screenshot ${i + 1}">${i + 1}</a>`).join('')}</nav>` : ''}` : placeholder(r)}</section>
    <header class="detail-heading"><div><div class="title-line"><h1>${escape(r.title)}</h1>${preview ? '<span class="pill">Preview</span>' : ''}</div><p class="detail-byline">${author(r, true)}<span>Free · ${escape(r.license)}</span></p><p class="detail-description">${escape(r.description)}</p><div class="detail-stats"><a href="#reviews"><span class="star" aria-hidden="true">☆</span> <span id="heading-rating">${escape(ratings(r))}</span> · 0 reviews</a><span>${escape(downloads(r))}</span><span>${r.installs} installs</span></div></div><div class="use-action"><a class="button" href="#master-prompt">Use this template <span aria-hidden="true">↗</span></a><span>Copy the prompt. Make it yours.</span></div></header>
    ${preview ? '<p class="notice">Preview template · Real screenshots and fresh-paste verification are pending.</p>' : ''}
    ${r.status === 'deprecated' ? '<p class="notice">This template is no longer maintained. Existing copies remain available.</p>' : ''}
    <nav class="section-nav" aria-label="On this template"><a href="#about">Overview</a><a href="#reviews">Reviews</a><a href="#slots">Customization</a><a href="#spec">Template details</a></nav>
    <div class="detail-layout"><div class="detail-main"><section id="about" class="detail-section"><h2>About this template</h2><p>${escape(r.spec.app.summary)}</p></section>
    <section id="reviews" class="detail-section"><h2>Community reviews</h2><p id="rating-summary">${escape(ratings(r))}</p><div id="rating-distribution" class="rating-distribution" aria-label="Rating distribution">${r.rating.distribution ? `${[5, 4, 3, 2, 1].map((stars) => `<div><span>${stars} stars</span><meter min="0" max="${r.rating.count}" value="${r.rating.distribution![String(stars)] ?? 0}"></meter><span>${r.rating.distribution![String(stars)] ?? 0}</span></div>`).join('')}` : ''}</div>${!preview ? `<div class="rating-control" data-rating="${escape(r.slug)}"><h3>Your rating</h3><div class="rating-buttons" role="group" aria-label="Choose a star rating">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-stars="${n}" aria-label="${n} ${n === 1 ? 'star' : 'stars'}" aria-pressed="false" disabled>☆</button>`).join('')}</div><p id="rating-status" class="micro" role="status">Loading your rating…</p></div>` : ''}<div class="reviews-empty"><span class="review-stars" aria-hidden="true">☆ ☆ ☆ ☆ ☆</span><h3>No written reviews yet</h3><p>Star ratings help others find a useful starting point.</p><p class="micro">Written reviews aren’t open yet.</p></div></section>
    <section id="slots" class="detail-section"><h2>Make it yours</h2><p>Muse asks these questions before building your Space.</p><div class="slots">${r.slots.map((slot) => `<article><div class="slot-heading"><h3>${escape(slot.label)}</h3><span class="micro">${slot.required ? 'Required' : 'Optional'}</span></div><p>${escape(slot.prompt_question)}</p><details><summary>More about this choice</summary><p>${escape(slot.description)}</p><p>Example: ${escape(valueText(slot.example))}</p><p>Default: ${escape(slot.default === null ? 'Muse will ask or leave it empty.' : valueText(slot.default))}</p><code>${escape(slot.placeholder)}</code></details></article>`).join('')}</div></section>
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
    <aside class="recipe-aside"><h2>Template information</h2><dl><div><dt>Created by</dt><dd>${author(r, true)}</dd></div><div><dt>Version</dt><dd>${escape(r.version)}</dd></div><div><dt>Updated</dt><dd>${escape(date(r.updated_at))}</dd></div><div><dt>Category</dt><dd>${escape(categories[r.category] ?? r.category)}</dd></div><div><dt>Compatibility</dt><dd>Muse ${escape(r.compatibility.muse_min_version)}+</dd></div><div><dt>License</dt><dd>${escape(r.license)}</dd></div></dl><p>Your copy starts empty. Your personal details stay in your Space.</p><details id="report"><summary>Report this template</summary><p>For takedowns or concerns, email <a href="mailto:takedown@muse-recipes.com">takedown@muse-recipes.com</a> with the template link and reason. No report is submitted from this page.</p></details></aside></div>`;
}
function start() {
  return `<div class="start-page"><header class="page-heading"><h1>A template. Your own Space.</h1><p>Connect Muse to discover templates and share what you make.</p></header><ol class="steps"><li><strong>Copy the prompt</strong><span>Everything you need is below.</span></li><li><strong>Paste it into Muse</strong><span>Connect and sign in with Google.</span></li><li><strong>Make something yours</strong><span>Pick a template, or prepare a Space to share.</span></li></ol>${promptBlock(onboarding, 'Connect to Muse Recipes', true)}<section id="contribute" class="contribute-note"><h2>Have a Space to share?</h2><p>Ask Muse to turn it into a reusable template, with your personal data removed and a few questions to make it someone else’s own.</p><p class="micro"><a href="/upload">Upload your template</a> for a human review before it joins the collection.</p></section><p class="already">Already connected? <a href="/browse">Browse templates</a></p></div>`;
}
function status(snapshot: Snapshot) {
  return `<div class="start-page"><header class="page-heading"><p class="eyebrow">Service status</p><h1>How things<br /><em>are running.</em></h1><p class="lede">Checks run from your browser when you open this page.</p>${snapshot.source === 'preview' ? '<p class="notice">Local preview · checks describe this origin, not production.</p>' : ''}</header><p id="status-summary" role="status" aria-live="polite">Live checks have not run yet.</p><section id="service-checks" class="health-list" aria-label="Service availability">${['Template catalog', 'Sign-in discovery', 'Muse connection'].map((name) => `<div><h2>${name}</h2><p>Not checked yet</p></div>`).join('')}</section><button id="refresh-status" type="button">Check again</button><noscript><p>JavaScript is required for live checks. Service health is unknown.</p></noscript><section class="detail-section"><h2>What these checks tell you</h2><p>These checks read the catalog, sign-in discovery metadata, and the Muse connection handshake. They do not sign in to Google, publish a template, or verify installs and updates. A successful check is not a guarantee that every feature is working.</p><p>Recipe #1’s real screenshots and fresh-paste test remain pending.</p></section><section class="detail-section"><h2>Need a hand?</h2><p>For takedowns or concerns: <a href="mailto:takedown@muse-recipes.com">takedown@muse-recipes.com</a>.</p><a class="text-link" href="/start">Connect Muse ↗</a></section></div>`;
}
export function routes(snapshot: Snapshot): string[] {
  return [
    '/',
    '/browse',
    '/start',
    '/status',
    '/upload',
    '/account',
    '/review',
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
  return `<div class="breadcrumb"><a href="/browse">← All templates</a></div><section class="creator-heading"><span class="creator-avatar" aria-label="Creator initials">${escape(initials)}</span><div><p class="micro">Community creator</p><h1>${escape(c.display_name)}</h1><p>Member since ${escape(date(c.member_since))}</p><p class="creator-counts">${c.downloads === null ? 'Downloads not recorded yet' : `Downloaded ${c.downloads.toLocaleString('en-US')} times`} · Used ${c.installs.toLocaleString('en-US')} times</p></div></section><section class="collection"><div class="section-title"><h2>Shared with the community</h2><span class="micro">${snapshot.entries.length} ${snapshot.entries.length === 1 ? 'template' : 'templates'}</span></div><div class="recipe-grid">${snapshot.entries.map((entry) => card(entry, false)).join('')}</div>${snapshot.entries.length ? '' : '<p>No published templates yet.</p>'}</section>`;
}

export function renderPage(
  path: string,
  snapshot: Snapshot,
  assets = '<link rel="stylesheet" href="/src/styles.css" /><script type="module" src="/src/site.ts"></script>',
): string {
  const recipe = snapshot.entries.find((entry) => path === `/recipe/${entry.recipe.slug}`)?.recipe;
  const title = snapshot.creator
    ? `${snapshot.creator.display_name} · Muse Recipes`
    : recipe
      ? `${recipe.title} · Muse Recipes`
      : ({
          '/': 'Muse Recipes',
          '/browse': 'Browse recipes · Muse Recipes',
          '/start': 'Get started · Muse Recipes',
          '/status': 'Service status · Muse Recipes',
          '/upload': 'Contribute · Muse Recipes',
          '/account': 'Account · Muse Recipes',
          '/review': 'Review queue · Muse Recipes',
        }[path] ?? 'Page not found · Muse Recipes');
  const description =
    recipe?.description ??
    'Find Muse Space templates made by the community. Make one yours, or share your own.';
  const body = snapshot.creator
    ? creatorProfile(snapshot)
    : ['/upload', '/account', '/review'].includes(path)
      ? productShell(path)
      : recipe
        ? detail(recipe, snapshot.source === 'preview')
        : path === '/'
          ? browse(snapshot, true)
          : path === '/browse'
            ? browse(snapshot)
            : path === '/start'
              ? start()
              : path === '/status'
                ? status(snapshot)
                : '<section class="page-heading"><h1>Page not found.</h1><p><a href="/browse">Find a recipe in the collection.</a></p></section>';
  const image = recipe?.screenshots[0] && safeImage(recipe.screenshots[0].url);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${escape(title)}</title><meta name="description" content="${escape(description)}" /><link rel="canonical" href="https://muse-recipes.com${escape(path)}" /><meta property="og:type" content="website" /><meta property="og:site_name" content="Muse Recipes" /><meta property="og:title" content="${escape(title)}" /><meta property="og:description" content="${escape(description)}" /><meta property="og:url" content="https://muse-recipes.com${escape(path)}" />${image ? `<meta property="og:image" content="https://muse-recipes.com${escape(image)}" /><meta property="og:image:alt" content="${escape(recipe.screenshots[0]!.alt)}" />` : ''}${snapshot.source === 'preview' ? '<meta name="robots" content="noindex" />' : ''}<meta name="color-scheme" content="light" /><link rel="icon" href="/favicon.svg" type="image/svg+xml" />${assets}</head><body><a class="skip-link" href="#main">Skip to content</a><header class="site-header"><a class="brand" href="/" aria-label="Muse Recipes home">Muse Recipes<span class="brand-dot" aria-hidden="true">.</span></a><nav aria-label="Main navigation"><a href="/browse" ${['/', '/browse'].includes(path) ? 'aria-current="page"' : ''}>Browse</a><a href="/upload" ${path === '/upload' ? 'aria-current="page"' : ''}>Contribute</a><a class="sign-in" href="/account">Account</a></nav></header><main id="main">${body}</main><footer class="site-footer"><p>Muse Recipes · Made by the community.</p><div class="footer-links"><a href="/start">Connect Muse</a><a href="mailto:takedown@muse-recipes.com">Takedowns</a><a href="/status">${snapshot.source === 'preview' ? 'Preview · Service status' : 'Service status'}</a></div></footer></body></html>`;
}
