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
function placeholder() {
  return `<div class="placeholder"><span class="placeholder-symbol" aria-hidden="true">[ &nbsp; ]</span><strong>A little room for what’s next.</strong><span>Real screenshots are on their way.</span><span class="micro">Screenshot verification pending</span></div>`;
}
function safeImage(url: string) {
  return /^\/assets\/templates\/[a-z0-9-]+\/\d+\.\d+\.\d+\/assets\/screenshots\/[a-z0-9-]+\.(png|webp)$/.test(
    url,
  )
    ? url
    : undefined;
}
function visual(r: Recipe) {
  const screenshot = r.screenshots[0];
  const url = screenshot && safeImage(screenshot.url);
  return url
    ? `<figure class="recipe-image"><img src="${escape(url)}" alt="${escape(screenshot.alt)}" /><figcaption>${escape(screenshot.caption)}</figcaption></figure>`
    : placeholder();
}
function ratings(r: Recipe, preview: boolean) {
  if (preview) return 'Ratings available after publication';
  return r.rating.count >= 3 && r.rating.average !== null
    ? `${r.rating.average.toFixed(1)} / 5 · ${r.rating.count} ratings`
    : `Not enough ratings yet · ${r.rating.count} ratings`;
}
function card(entry: Entry, preview: boolean) {
  const r = entry.recipe;
  return `<article class="recipe-card" data-card="${escape(JSON.stringify(searchCard(entry)))}">
    <a class="card-visual" href="/recipe/${escape(r.slug)}" aria-label="View ${escape(r.title)}">${visual(r)}</a>
    <div class="card-body"><div class="eyebrow">${escape(categories[r.category] ?? r.category)} <span>${preview ? 'Preview' : `v${escape(r.version)}`}</span></div>
    <h3><a href="/recipe/${escape(r.slug)}">${escape(r.title)}</a></h3><p>${escape(r.description)}</p>
    <div class="card-meta"><span>By ${escape(r.author.display_name)}</span><span>v${escape(r.version)}</span></div>
    <p class="micro">${escape(ratings(r, preview))}${preview ? '' : ` · ${r.installs} installs`}</p>
    <p class="micro">Updated <time datetime="${escape(r.updated_at)}">${escape(date(r.updated_at))}</time></p></div></article>`;
}
function promptBlock(text: string, title: string, start = false) {
  return `<section class="prompt-card" aria-labelledby="prompt-title"><div class="prompt-toolbar"><div><p class="eyebrow">${start ? 'Your first connection' : 'The master prompt'}</p><h2 id="prompt-title">${title}</h2></div><button type="button" data-copy="prompt">Copy prompt</button></div><p id="copy-status" class="copy-status" role="status" aria-live="polite">${start ? 'Copy this whole prompt, then paste it into Muse.' : 'Copy the complete prompt. Muse will ask what to make yours.'}</p><pre id="prompt" tabindex="0" data-prompt="${escape(text)}">${escape(text)}</pre><noscript><p>Select the prompt above and copy it manually.</p></noscript></section>`;
}
function home(snapshot: Snapshot) {
  const entry = snapshot.entries[0];
  return `<section class="home-hero"><p class="eyebrow">A collection of possibilities</p><h1>A starting point.<br /><em>Something yours.</em></h1><p class="lede">Thoughtful templates for your Muse Space.<br />Take a recipe, make it your own, start fresh.</p><div class="actions"><a class="button" href="/browse">Explore recipes</a><a class="text-link" href="/start">How to get started</a></div><p class="hero-note">Free to use. Made to be made your own.</p></section>
    <section class="featured"><div class="section-heading"><div><p class="eyebrow">From the collection</p><h2>Start with a little structure.</h2></div><a href="/browse" class="text-link">Browse all recipes</a></div>
    ${entry ? `<div class="featured-recipe"><div class="feature-copy"><span class="pill">${snapshot.source === 'preview' ? 'Recipe preview' : escape(categories[entry.recipe.category])}</span><h3>${escape(entry.recipe.title)}</h3><p>${escape(entry.recipe.description)}</p><a class="button secondary" href="/recipe/${escape(entry.recipe.slug)}">Explore the recipe</a><p class="micro">${snapshot.source === 'preview' ? 'Screenshots and fresh-paste verification pending.' : `By ${escape(entry.recipe.author.display_name)}`}</p></div>${visual(entry.recipe)}</div>` : '<p class="empty">The collection is taking shape. Check back for the first published recipe.</p>'}</section>
    <section class="how"><div><p class="eyebrow">Yours from the start</p><h2>A recipe, not<br />someone else’s data.</h2></div><div><h3>Find your starting point</h3><p>Explore the structure, design and details before you copy a thing.</p></div><div><h3>Let Muse make it yours</h3><p>Paste the prompt. Answer a few questions. Build a fresh Space around your own life.</p></div></section>`;
}
function browse(snapshot: Snapshot) {
  const tags = [...new Set(snapshot.entries.flatMap((entry) => entry.recipe.tags))].sort();
  return `<header class="page-heading"><p class="eyebrow">The collection</p><h1>Find your next<br /><em>starting point.</em></h1><p class="lede">A little structure for the things you do.</p></header>
    <form id="browse-form" class="filters" action="/browse"><label class="search-field">Search recipes<input type="search" name="q" placeholder="Try workouts, sessions, or timers" /></label><label>Category<select name="category"><option value="">All categories</option>${Object.entries(
      categories,
    )
      .map(([key, label]) => `<option value="${key}">${escape(label)}</option>`)
      .join(
        '',
      )}<option value="work">Work</option></select></label><label>Tag<select name="tag"><option value="">All tags</option>${tags.map((tag) => `<option>${escape(tag)}</option>`).join('')}</select></label><label>Sort by<select name="sort"><option value="popular">Most installed</option><option value="rating">Highest rated</option><option value="newest">Newest</option><option value="updated">Recently updated</option></select></label><button class="secondary" type="submit">Search</button></form>
    <div class="results-line"><p id="result-count" role="status">${snapshot.entries.length} ${snapshot.entries.length === 1 ? 'recipe' : 'recipes'}</p><button id="clear-filters" class="plain" type="button">Clear filters</button></div>
    <noscript><p class="notice">All recipes are shown below. Enable JavaScript to filter, sort and search.</p></noscript>
    <div id="recipe-grid" class="recipe-grid">${snapshot.entries.map((entry) => card(entry, snapshot.source === 'preview')).join('')}</div><div id="empty-results" class="empty" ${snapshot.entries.length ? 'hidden' : ''}><h2>No recipes here yet.</h2><p>Try a different search or clear your filters.</p></div>
    ${snapshot.source === 'preview' ? '<p class="collection-note">A small beginning. This is the canonical Recipe #1 preview; publication awaits real screenshots and a fresh-paste test.</p>' : ''}`;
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
  return `<div class="breadcrumb"><a href="/browse">All recipes</a><span>/</span><span>${escape(categories[r.category] ?? r.category)}</span></div><header class="detail-hero"><div><p class="eyebrow">Recipe #${r.recipe_number} <span>v${escape(r.version)}</span></p><h1>${escape(r.title)}</h1><p class="lede">${escape(r.description)}</p><p class="byline">By ${escape(r.author.display_name)} · Updated ${escape(date(r.updated_at))}</p><div class="actions"><a class="button" href="#master-prompt">Get the prompt</a><a class="button secondary" href="/start">Connect Muse</a></div><p class="micro">Free · ${escape(r.license)} · Muse ${escape(r.compatibility.muse_min_version)}+</p></div>${visual(r)}</header>
    ${preview ? '<aside class="notice"><strong>A recipe in progress.</strong> Real screenshots and the fresh-paste verification test are still pending. Explore the full recipe below; this preview is not a verified release.</aside>' : ''}
    ${r.status === 'deprecated' ? '<aside class="notice">This recipe is deprecated. Existing copies remain available.</aside>' : ''}
    <nav class="section-nav" aria-label="On this recipe"><a href="#master-prompt">Prompt</a><a href="#spec">The spec</a><a href="#slots">Make It Yours</a><a href="#verification">Verification</a><a href="#changelog">Changelog</a></nav>
    <div class="detail-layout"><div class="detail-main"><div id="master-prompt">${promptBlock(r.master_prompt, 'One prompt. Your own Space.')}</div><p class="micro">Copying is free and needs no sign-in. Copy-paste does not create an install record or enable update checks. Connected installs and downloads become available after launch.</p>
    <section id="spec" class="detail-section"><p class="eyebrow">The blueprint</p><h2>Every detail, spelled out.</h2><p>The structure, content and behaviour Muse will build.</p>${numberedSpec(r)}</section>
    <section id="slots" class="detail-section"><p class="eyebrow">Make It Yours</p><h2>Same starting point.<br />Your own details.</h2><p>Muse asks these questions before building. Skip optional details if you prefer.</p><div class="slots">${r.slots.map((slot) => `<article><div class="slot-heading"><h3>${escape(slot.label)}</h3><span class="pill">${slot.required ? 'Required' : 'Optional'}</span></div><p>${escape(slot.prompt_question)}</p><p class="muted">${escape(slot.description)}</p><details><summary>See example & default</summary><p><strong>Example:</strong> ${escape(valueText(slot.example))}</p><p><strong>Default:</strong> ${escape(slot.default === null ? 'Empty; Muse will ask or leave it blank.' : valueText(slot.default))}</p><code>${escape(slot.placeholder)}</code></details></article>`).join('')}</div></section>
    <section id="verification" class="detail-section"><p class="eyebrow">Check your Space</p><h2>Verification checklist</h2><p>${r.verification.checked_at ? `Last checked ${escape(date(r.verification.checked_at))} · Fidelity ${r.verification.fidelity_score}/100 · Grade ${escape(r.verification.grade)}` : 'Fresh-paste test pending. These are checks to perform, not passed results.'}</p><ul class="checklist">${r.spec.checklist.map((check) => `<li><span class="check-box" aria-hidden="true"></span><div><span class="micro">${escape(check.category.replaceAll('_', ' '))}</span><p>${escape(check.check)}</p></div></li>`).join('')}</ul></section>
    <section id="changelog" class="detail-section"><p class="eyebrow">A living recipe</p><h2>Changelog</h2>${[
      ...r.changelog,
    ]
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) ||
          b.version.localeCompare(a.version, undefined, { numeric: true }),
      )
      .map(
        (change) =>
          `<article class="change"><div><strong>v${escape(change.version)}</strong><span class="micro">${escape(date(change.date))} · ${escape(change.type)}</span></div><p>${escape(change.summary)}</p></article>`,
      )
      .join('')}</section></div>
    <aside class="recipe-aside"><section><p class="eyebrow">Community</p><h2>Ratings</h2><p>${escape(ratings(r, preview))}</p>${preview ? '<p class="micro">No ratings or usage numbers are claimed for this preview.</p>' : `<p class="micro">${r.installs} installs. Rating distribution is not supplied by the current API.</p>`}</section><section><p class="eyebrow">Created by</p><div class="creator-mark" aria-hidden="true">M</div><h2>${escape(r.author.display_name)}</h2><p>Shared under ${escape(r.license)}. A starting point you can make your own.</p></section><section><h2>Good to know</h2><p>Your copy starts empty. Your personal details stay in your own Space.</p><a href="#report">Report this template</a></section></aside></div>
    <section id="report" class="notice"><div><strong>Report this template</strong><p>Reporting opens after launch, with options for spam, personal information, malicious content, copyright and other concerns. No report is submitted from this preview. <a href="/status">Check service status</a>.</p></div></section>`;
}
function start() {
  return `<div class="start-page"><header class="page-heading"><p class="eyebrow">A one-time hello</p><h1>Your Muse.<br /><em>Meet the recipes.</em></h1><p class="lede">Connect Muse to Muse Recipes once, then browse, install, and update templates from inside Muse.</p></header><ol class="steps"><li>Copy the prompt</li><li>Paste it into Muse</li><li>Muse connects and signs you in</li></ol>${promptBlock(onboarding, 'Start a conversation.', true)}<p class="notice">Connection is not live in this preview. Google sign-in and template commands need a deployed service.</p><p class="already">Already connected? <a href="/browse">Browse templates</a></p><details class="trouble"><summary>Having trouble?</summary><p>Make sure you're pasting into a Muse chat, not the browser address bar. If Muse says it can't reach the server, check status at <a href="/status">/status</a>.</p></details></div>`;
}
function status(snapshot: Snapshot) {
  return `<div class="start-page"><header class="page-heading"><p class="eyebrow">Service status</p><h1>A clear view<br /><em>of where we are.</em></h1><p class="lede">${snapshot.source === 'preview' ? 'You’re viewing a local preview. Live service health has not been verified.' : 'This page describes the build snapshot. It is not a live health monitor.'}</p></header><section class="health-list" aria-label="Service availability"><div><h2>Recipe pages</h2><p>${snapshot.source === 'preview' ? 'Available in preview · canonical Recipe #1' : 'Generated from the catalog API'}</p></div><div><h2>Muse connection & Google sign-in</h2><p>Live checks pending deployment</p></div><div><h2>Recipe #1 verification</h2><p>Real screenshots and fresh-paste test pending</p></div><div><h2>Installs, downloads & reporting</h2><p>Not available in this preview</p></div></section><section class="detail-section"><h2>Trouble connecting?</h2><p>Paste the full onboarding prompt into a Muse chat. If Muse cannot reach the service, the connection will need to wait until deployment and live checks are complete.</p><div class="actions"><a class="button" href="/start">Back to getting started</a><a class="text-link" href="/browse">Explore the recipes</a></div></section></div>`;
}
export function routes(snapshot: Snapshot): string[] {
  return [
    '/',
    '/browse',
    '/start',
    '/status',
    ...snapshot.entries.map((entry) => `/recipe/${entry.recipe.slug}`),
  ];
}
export function renderPage(
  path: string,
  snapshot: Snapshot,
  assets = '<link rel="stylesheet" href="/src/styles.css" /><script type="module" src="/src/site.ts"></script>',
): string {
  const recipe = snapshot.entries.find((entry) => path === `/recipe/${entry.recipe.slug}`)?.recipe;
  const title = recipe
    ? `${recipe.title} · Muse Recipes`
    : ({
        '/': 'Muse Recipes',
        '/browse': 'Browse recipes · Muse Recipes',
        '/start': 'Get started · Muse Recipes',
        '/status': 'Service status · Muse Recipes',
      }[path] ?? 'Page not found · Muse Recipes');
  const description =
    recipe?.description ??
    'Thoughtful templates for your Muse Space. Take a recipe, make it your own, start fresh.';
  const body = recipe
    ? detail(recipe, snapshot.source === 'preview')
    : path === '/'
      ? home(snapshot)
      : path === '/browse'
        ? browse(snapshot)
        : path === '/start'
          ? start()
          : path === '/status'
            ? status(snapshot)
            : '<section class="page-heading"><h1>Page not found.</h1><p><a href="/browse">Find a recipe in the collection.</a></p></section>';
  const image = recipe?.screenshots[0] && safeImage(recipe.screenshots[0].url);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${escape(title)}</title><meta name="description" content="${escape(description)}" /><link rel="canonical" href="https://muse-recipes.com${escape(path)}" /><meta property="og:type" content="website" /><meta property="og:site_name" content="Muse Recipes" /><meta property="og:title" content="${escape(title)}" /><meta property="og:description" content="${escape(description)}" /><meta property="og:url" content="https://muse-recipes.com${escape(path)}" />${image ? `<meta property="og:image" content="https://muse-recipes.com${escape(image)}" /><meta property="og:image:alt" content="${escape(recipe.screenshots[0]!.alt)}" />` : ''}${snapshot.source === 'preview' ? '<meta name="robots" content="noindex" />' : ''}<meta name="color-scheme" content="light" /><link rel="icon" href="/favicon.svg" type="image/svg+xml" />${assets}</head><body><a class="skip-link" href="#main">Skip to content</a><header class="site-header"><a class="brand" href="/" aria-label="Muse Recipes home"><span class="brand-symbol" aria-hidden="true">m.</span>muse recipes</a><nav aria-label="Main navigation"><a href="/browse" ${path === '/browse' ? 'aria-current="page"' : ''}>Browse</a><a href="/start" ${path === '/start' ? 'aria-current="page"' : ''}>Get started</a></nav></header><main id="main">${body}</main><footer class="site-footer"><a class="brand" href="/">muse recipes</a><p>A little structure. A lot of possibility.</p><a href="/status">${snapshot.source === 'preview' ? 'Preview · Service status' : 'Service status'}</a></footer></body></html>`;
}
