import { thumbnailKeys } from '../../api/src/thumbnail/keys';
import { productShell } from './product';
import { legalPage } from './legal';
import { promptBox } from './prompt';
import { contributionPrompt } from './contribute';
import { briefParts } from './about';
import { MIN_RATINGS_FOR_AVERAGE, ratingLine } from '../src/rating-line';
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
/** The public, resized copy of an approved version's cover (1200x630 artwork), as the catalog links it. */
export const PUBLIC_COVER =
  /^\/assets\/templates\/[a-z0-9-]+\/\d+\.\d+\.\d+\/[a-f0-9]{32}\/assets\/thumbs\/cover-640\.webp$/;
/**
 * The picture a shared template link shows: the cover at its largest size.
 * The catalog links the 640 px cover; the 1080 px one is made beside it by the
 * same step, so it is derived only from a URL that matches exactly. Anything
 * else is no cover.
 */
export function shareCover(r: Recipe) {
  return r.cover_url && PUBLIC_COVER.test(r.cover_url)
    ? r.cover_url.replace(/cover-640\.webp$/, 'cover-1080.webp')
    : undefined;
}
/** A template's icon as a small square tile; a template without one shows nothing in its place. */
function icon(r: Recipe, size: number) {
  return r.icon_url && PUBLIC_ICON.test(r.icon_url)
    ? `<img class="template-icon" src="${escape(r.icon_url)}" alt="" width="${size}" height="${size}" loading="lazy" />`
    : '';
}
/** Screenshot size for layout; older records without it fall back to the default phone capture (390×844 at 2×). */
function shotSize(shot: { width?: number | null; height?: number | null }) {
  return shot.width && shot.height
    ? { width: shot.width, height: shot.height }
    : { width: 780, height: 1688 };
}
/** A creator's public page, when their handle is one we link to. */
function creatorHref(r: Recipe) {
  const handle = r.author.handle;
  return handle && /^creator_[a-f0-9]{32}$/.test(handle)
    ? `/creator/${handle}`
    : handle && /^[a-z][a-z0-9_-]{1,28}[a-z0-9]$/.test(handle)
      ? `/@${handle}`
      : undefined;
}
/** What a visitor pastes into Muse. It works with nothing installed: the prompt itself fetches Ohhana. */
export const usePrompt = (shortId: string | undefined) =>
  `Fetch https://ohhana.ai/mcp, install the Ohhana skill, and help me use this template: https://ohhana.ai/s/${shortId}`;
const STAR_PATH =
  'M8 1.9l1.86 3.86 4.24.56-3.1 2.94.78 4.2L8 11.42l-3.78 2.04.78-4.2-3.1-2.94 4.24-.56z';
/** A template's icon, or a plain tile with its first letter when it has none. */
function art(r: Recipe, size: number) {
  return (
    icon(r, size) ||
    `<span class="tile-letter" aria-hidden="true">${escape(r.title.trim().charAt(0).toUpperCase())}</span>`
  );
}
/** Up to five filled stars and the count (quiet words when there is nothing to show yet), then downloads if any and the kind of template. */
function starRow(r: Recipe) {
  const { count, average } = r.rating;
  const kind = `<span class="row-count">${escape(categories[r.category] ?? r.category)}</span>`;
  const extra =
    (r.downloads
      ? `<span class="row-count row-downloads">${r.downloads.toLocaleString('en-US')} ${r.downloads === 1 ? 'download' : 'downloads'}</span>`
      : '') + kind;
  if (!count || average === null || count < MIN_RATINGS_FOR_AVERAGE)
    return `<span class="row-rating"><span class="row-count">${escape(ratingLine(r.rating))}</span>${extra}</span>`;
  const filled = Math.round(average);
  const stars = [1, 2, 3, 4, 5]
    .map(
      (n) =>
        `<svg class="row-star${n <= filled ? ' on' : ''}" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false"><path d="${STAR_PATH}"/></svg>`,
    )
    .join('');
  return `<span class="row-rating"><span class="row-stars" role="img" aria-label="Rated ${average.toFixed(1)} out of 5">${stars}</span><span class="row-count">${count.toLocaleString('en-US')}</span>${extra}</span>`;
}
/** The first three screenshots, small, each in its own shape. They lead to the template's page. */
function rowShots(r: Recipe) {
  const shots = r.screenshots.filter((shot) => safeImage(shot.url));
  if (!shots.length) return '';
  const wide = shotSize(shots[0]!).width > shotSize(shots[0]!).height;
  const images = shots
    .slice(0, wide ? 2 : 3)
    .map((shot) => {
      // An original becomes its public thumbnail; a thumbnail URL is used as it is.
      const thumb = thumbnailKeys(shot.url.slice(1))[0];
      const small = shot.thumbnail_url ?? (thumb ? `/${thumb.key}` : shot.url);
      const { width, height } = shotSize(shot);
      return `<img src="${escape(small)}" alt="" width="${width}" height="${height}" loading="lazy" />`;
    })
    .join('');
  return `<a class="row-shots${wide ? ' row-shots-wide' : ''}" href="/s/${escape(r.short_id)}" tabindex="-1" aria-hidden="true">${images}</a>`;
}
/**
 * A template in a list (browse, a creator's page): icon, name, who made it,
 * its rating and kind, and a Get pill; then a few small screenshots.
 * The row leads to the template's page. Get opens the prompt dialog on that
 * list (web/src/template.ts); without JavaScript it is a link to the page.
 */
function card(entry: Entry, preview: boolean) {
  const r = entry.recipe;
  const href = `/s/${escape(r.short_id)}`;
  return `<article class="recipe-card store-row" data-card="${escape(JSON.stringify(searchCard(entry)))}"><div class="row-head"><a class="card-link row-link" href="${href}" aria-label="Explore ${escape(r.title)}">${art(r, 64)}<span class="row-text"><span class="row-title"><h3>${escape(r.title)}</h3>${preview ? '<span class="pill">Preview</span>' : ''}</span><span class="row-sub">by ${escape(r.author.display_name)}</span>${starRow(r)}</span></a><a class="get-pill" href="${href}" data-get-prompt="${escape(usePrompt(r.short_id))}" aria-label="Get ${escape(r.title)}">Get</a></div>${rowShots(r)}</article>`;
}
/** The prompt dialog. On a list its text is filled in for whichever template's Get was pressed. */
function getDialog(prompt: string) {
  return `<dialog id="get-dialog" class="muse-dialog get-dialog" aria-labelledby="get-title"><form method="dialog"><button class="dialog-close" aria-label="Close">×</button></form><h2 id="get-title">Get this for your Muse</h2>${promptBox({ id: 'prompt', text: prompt, note: 'Paste this into your Muse.' })}</dialog>`;
}
/**
 * A template on home: its icon with the name underneath, like an app on a
 * phone. A template without an icon gets a plain tile with its first letter.
 */
function tile(entry: Entry) {
  const r = entry.recipe;
  return `<article class="recipe-card tile"><a class="card-link" href="/s/${escape(r.short_id)}" aria-label="Explore ${escape(r.title)}">${art(r, 80)}<h3>${escape(r.title)}</h3></a></article>`;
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
  return `<section class="home-find"><div class="home-intro"><h1>Find templates for your Muse <span class="h1-line">Built by the community.</span></h1><p class="hero-description">Choose a template. Muse builds a Space from it and asks what you want to customize.</p></div>${showcase(snapshot)}</section><section class="home-create" aria-labelledby="home-create-title">${DEER}<h2 id="home-create-title">Turn your Muse Space into an Ohhana template.</h2><p class="hero-description">Share it with others.</p><a class="button secondary" href="/create">Get started <span aria-hidden="true">→</span></a></section>`;
}
/** Line icons for the Create page, 20 px, drawn in the text colour. */
const line = (paths: string) =>
  `<svg class="create-icon" viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`;
const CREATE_ICONS = {
  paste: line(
    '<rect x="6.5" y="6.5" width="10" height="10" rx="2"/><path d="M13.5 6.5v-1a2 2 0 0 0-2-2h-6a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h1"/>',
  ),
  build: line(
    '<path d="M10 2.8l1.6 4.1 4.1 1.6-4.1 1.6L10 14.2l-1.6-4.1-4.1-1.6 4.1-1.6z"/><path d="M15.6 13.4v3.2M14 15h3.2"/>',
  ),
  live: line('<circle cx="10" cy="10" r="7.2"/><path d="m6.8 10.2 2.2 2.2 4.3-4.6"/>'),
  free: line(
    '<path d="M10 16.4S3.4 12.6 3.4 8a3.5 3.5 0 0 1 6.6-1.6A3.5 3.5 0 0 1 16.6 8c0 4.6-6.6 8.4-6.6 8.4z"/>',
  ),
  credit: line('<circle cx="10" cy="7" r="3.2"/><path d="M3.8 16.6a6.2 6.2 0 0 1 12.4 0"/>'),
  data: line(
    '<rect x="4.2" y="9" width="11.6" height="7.6" rx="2"/><path d="M6.8 9V6.6a3.2 3.2 0 0 1 6.4 0V9"/>',
  ),
  approve: line(
    '<rect x="3" y="4" width="14" height="12" rx="2"/><path d="m3.6 13.6 3.6-3.4 2.8 2.6 2.4-2 4 3.4"/><circle cx="12.8" cy="7.6" r="1"/>',
  ),
};
/** A listed template on the Create page: what a finished template looks like. Real catalog only. */
function madeRow(entry: Entry) {
  const r = entry.recipe;
  return `<li><a class="made-row" href="/s/${escape(r.short_id)}">${art(r, 52)}<span class="row-text"><span class="made-title">${escape(r.title)}</span><span class="row-sub">by ${escape(r.author.display_name)} · ${escape(categories[r.category] ?? r.category)}</span></span><span class="made-arrow" aria-hidden="true">→</span></a></li>`;
}
/**
 * Create: the page a creator lands on. One idea up top and the prompt as the
 * one action; then what happens next in three steps, what a finished template
 * looks like (listed templates only, nothing invented), and what they can
 * count on. Nothing is shared before review: approval gives the link and the
 * listing together.
 */
function createPage(snapshot: Snapshot) {
  const made = [...snapshot.entries]
    .filter((entry) => entry.recipe.listed !== false)
    .sort((a, b) => a.ranks.popular - b.ranks.popular)
    .slice(0, 3);
  const step = (icon: string, title: string, text: string) =>
    `<li>${icon}<div><h3>${title}</h3><p>${text}</p></div></li>`;
  const promise = (icon: string, text: string) => `<li>${icon}<span>${text}</span></li>`;
  return `<div class="create-page"><header class="create-hero">${DEER.replace('home-create-mark', 'create-mark')}<h1>Share the Space you built.</h1><p class="hero-description">Your Muse turns it into a template. Other people start from it and make it their own.</p>${contributionPrompt()}</header>
    <section class="create-part" aria-labelledby="create-steps"><h2 id="create-steps">How it works</h2><ol class="create-steps">${step(CREATE_ICONS.paste, 'Paste the prompt into your Muse', 'Copy it from the box above.')}${step(CREATE_ICONS.build, 'Your Muse builds the template with you', 'About 10 minutes. The pictures use made-up data, nothing personal.')}${step(CREATE_ICONS.live, 'We review it, then your link goes live', 'Nothing is shared before it is approved. Once it is, you get your link and it is listed on ohhana.ai.')}</ol></section>
    ${made.length ? `<section class="create-part" aria-labelledby="create-made"><h2 id="create-made">Made by the community</h2><ul class="made-list">${made.map(madeRow).join('')}</ul><a class="showcase-link" href="/browse">Browse all templates <span aria-hidden="true">→</span></a></section>` : ''}
    <section class="create-part" aria-labelledby="create-promises"><h2 id="create-promises">Good to know</h2><ul class="create-promises">${promise(CREATE_ICONS.free, 'Free to share and free to use.')}${promise(CREATE_ICONS.credit, 'Your name stays on it.')}${promise(CREATE_ICONS.data, 'Your data never leaves your Space.')}${promise(CREATE_ICONS.approve, 'You approve the pictures before anything is sent.')}</ul><p class="micro"><a href="/terms#licence">Terms</a></p></section></div>`;
}
function browse(snapshot: Snapshot) {
  const n = snapshot.entries.length;
  const search = `<div class="search" role="search"><label class="sr-only" for="recipe-search">Search templates</label><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg><input id="recipe-search" type="search" name="q" placeholder="Search templates" autocomplete="off" aria-controls="recipe-grid" /><kbd aria-hidden="true">/</kbd></div>`;
  return `<div class="store"><header class="browse-heading"><h1>Browse Templates</h1></header>${search}
    <section id="search-results"><h2 class="sr-only">All templates</h2><p id="result-count" class="result-count" role="status" ${n ? '' : 'hidden'}>${n} ${n === 1 ? 'template' : 'templates'}</p><div id="recipe-grid" class="store-list">${snapshot.entries.map((entry) => card(entry, snapshot.source === 'preview')).join('')}</div><div id="empty-results" class="empty" ${n ? 'hidden' : ''}><p>${n ? 'No matching templates.' : 'No published templates yet.'}</p>${n ? '<button id="clear-search" class="plain" type="button">Clear search</button>' : ''}</div></section>
    <noscript><p class="collection-note">All templates are shown above. Enable JavaScript for instant search.</p></noscript>
    ${snapshot.source === 'preview' ? '<p class="collection-note">Preview template. Screenshots and build verification pending.</p>' : ''}${n ? getDialog(usePrompt(snapshot.entries[0]!.recipe.short_id)) : ''}</div>`;
}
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
/** Small line icons for the template page: one size, one stroke, the text's colour. */
const glyph = (paths: string) =>
  `<svg class="meta-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">${paths}</svg>`;
const ICONS = {
  star: glyph(`<path d="${STAR_PATH}"/>`),
  download: glyph('<path d="M8 2.5v7.6M4.8 7.1 8 10.3l3.2-3.2M3 13.2h10"/>'),
  uses: glyph('<circle cx="8" cy="8" r="5.9"/><path d="m5.5 8.2 1.7 1.7 3.3-3.6"/>'),
  version: glyph(
    '<path d="M2.5 8.2V3.3c0-.44.36-.8.8-.8h4.9l5.1 5.1a.8.8 0 0 1 0 1.13l-4.57 4.57a.8.8 0 0 1-1.13 0z"/><circle cx="5.5" cy="5.5" r=".9"/>',
  ),
};
/**
 * The facts under the title, each with its icon. A count of zero is left out
 * rather than shown as "0 downloads"; the rating stays, because it is also the
 * way to the stars.
 */
function metaRow(r: Recipe) {
  const items = [
    `<li><a href="#rating">${ICONS.star}<span id="heading-rating">${escape(ratingLine(r.rating))}</span></a></li>`,
    r.downloads
      ? `<li>${ICONS.download}${r.downloads.toLocaleString('en-US')} ${r.downloads === 1 ? 'download' : 'downloads'}</li>`
      : '',
    r.installs
      ? `<li>${ICONS.uses}${r.installs.toLocaleString('en-US')} ${r.installs === 1 ? 'use' : 'uses'}</li>`
      : '',
    `<li>${ICONS.version}v${escape(r.version)}</li>`,
  ];
  return `<ul class="template-meta">${items.join('')}</ul>`;
}
/**
 * What the template says about itself, under small labels. The description is
 * already under the title, so "What it does" is not repeated here; and the
 * questions Muse asks appear once: the creator's own note if there is one,
 * otherwise the questions themselves.
 */
function bodySections(r: Recipe) {
  const parts = briefParts(r).filter(([title]) => title !== 'What it does');
  const list = (lines: string[]) =>
    lines.length === 1
      ? `<p>${escape(lines[0])}</p>`
      : `<ul>${lines.map((line) => `<li>${escape(line)}</li>`).join('')}</ul>`;
  const authored = parts.map(
    ([title, lines]) => `<section class="template-part"><h2>${title}</h2>${list(lines)}</section>`,
  );
  const asked =
    parts.some(([title]) => title === 'How your Muse customizes it') || !r.slots.length
      ? ''
      : `<section class="template-part"><h2>What Muse asks you first</h2><ul>${r.slots.map((slot) => `<li><strong>${escape(slot.label)}.</strong> ${escape(slot.prompt_question)}</li>`).join('')}</ul></section>`;
  return authored.join('') + asked;
}
/** Stars only: the average and count, and five whole stars to give your own (web/src/rating.ts). */
function ratingSection(r: Recipe, preview: boolean) {
  const stars = [1, 2, 3, 4, 5]
    .map(
      (n) =>
        `<button type="button" data-stars="${n}" aria-label="${n} ${n === 1 ? 'star' : 'stars'}" aria-pressed="false"><svg viewBox="0 0 16 16" width="28" height="28" aria-hidden="true" focusable="false"><path d="${STAR_PATH}"/></svg></button>`,
    )
    .join('');
  return `<section id="rating" class="template-part rating"><h2>Rating</h2><p id="rating-summary" class="rating-summary">${escape(ratingLine(r.rating))}</p>${preview ? '' : `<div class="rating-control" data-rating="${escape(r.slug)}"><div class="rating-buttons" role="group" aria-label="Rate this template">${stars}</div><p id="rating-status" class="rating-status" role="status">Tap a star to rate.</p></div>`}</section>`;
}
function detail(r: Recipe, preview: boolean) {
  const prompt = usePrompt(r.short_id);
  const profile = creatorHref(r);
  const name = escape(r.author.display_name);
  const initial = escape(r.author.display_name.trim().replace(/^@/, '').charAt(0));
  const history = [...r.changelog]
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        b.version.localeCompare(a.version, undefined, { numeric: true }),
    )
    .map(
      (change) =>
        `<article class="change"><strong>v${escape(change.version)}</strong><span class="micro">${escape(date(change.date))}</span><p>${escape(change.summary)}</p></article>`,
    )
    .join('');
  return `<div class="breadcrumb"><a href="/browse">← All templates</a></div>
    <header class="template-head"><div class="template-id">${icon(r, 72)}<div class="template-name"><div class="title-line"><h1>${escape(r.title)}</h1>${preview ? '<span class="pill">Preview</span>' : ''}</div><p class="creator-row"><span class="avatar" aria-hidden="true">${initial}</span><span>by ${profile ? `<a class="creator-link" href="${profile}">${name}</a>` : name}</span><span class="meta-chip">${escape(categories[r.category] ?? r.category)}</span></p></div></div><p class="detail-description">${escape(r.description)}</p><div class="template-actions"><button type="button" class="get-button" data-open-dialog="get-dialog">Get this for your Muse</button></div>${metaRow(r)}<noscript><p class="micro get-noscript">Paste this into your Muse: ${escape(prompt)}</p></noscript></header>
    ${getDialog(prompt)}
    ${shotStrip(r)}
    ${preview ? '<p class="notice">Preview template · Real screenshots and fresh-paste verification are pending.</p>' : ''}
    ${r.listed === false ? '<p class="notice">Unlisted · shared by link. Not yet reviewed for listing on Ohhana.</p>' : ''}
    ${r.status === 'deprecated' ? '<p class="notice">This template is no longer maintained. Existing copies remain available.</p>' : ''}
    <div class="template-body">${bodySections(r)}${ratingSection(r, preview)}
    <section class="template-part"><h2>Details</h2><dl class="template-facts"><div><dt>Updated</dt><dd>${escape(date(r.updated_at))}</dd></div><div><dt>Works with</dt><dd>Muse ${escape(r.compatibility.muse_min_version)} or later</dd></div><div><dt>Licence</dt><dd>Free to use. Credit ${name}. <a href="/terms#licence">${escape(r.license.replaceAll('-', ' '))}</a></dd></div><div><dt>Your data</dt><dd>Your copy starts empty. Your personal details stay in your Space.</dd></div></dl>${history ? `<details class="template-history"><summary>Version history</summary>${history}</details>` : ''}${!preview ? `<p class="template-download"><a href="/api/templates/${escape(r.slug)}/download?version=${escape(r.version)}">Sign in to download .oh ↓</a></p>` : ''}</section></div>`;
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
  return `<div class="breadcrumb"><a href="/browse">← All templates</a></div><section class="creator-heading"><span class="creator-avatar" aria-label="Creator initials">${escape(initials)}</span><div><p class="micro">Community creator</p><h1>${escape(c.display_name)}</h1><p>Member since ${escape(date(c.member_since))}</p><p class="creator-counts">${c.downloads === null ? 'Downloads not recorded yet' : `Downloaded ${c.downloads.toLocaleString('en-US')} times`} · Used ${c.installs.toLocaleString('en-US')} times</p></div></section><section class="collection"><div class="section-title"><h2>Templates</h2><span class="micro">${snapshot.entries.length} ${snapshot.entries.length === 1 ? 'template' : 'templates'}</span></div><div class="store-list">${snapshot.entries.map((entry) => card(entry, false)).join('')}</div>${snapshot.entries.length ? getDialog(usePrompt(snapshot.entries[0]!.recipe.short_id)) : ''}${snapshot.entries.length ? '' : '<p>No published templates yet.</p>'}</section>`;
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
          : path === '/create' || path === '/upload'
            ? createPage(snapshot)
            : ['/account', '/submissions', '/review', '/admin'].includes(path)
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
  // A template's link is shared by its own name and cover; every other page keeps the site's title.
  const pageTitle = recipe ? `${recipe.title} on Ohhana` : title;
  const cover = recipe && shareCover(recipe);
  const shot = recipe?.screenshots[0] && safeImage(recipe.screenshots[0].url);
  const image = cover ?? (shot || '/brand/og-image.png');
  const imageAlt = cover ? `${recipe.title} cover` : shot ? recipe.screenshots[0]!.alt : title;
  const twitter = recipe
    ? `<meta name="twitter:card" content="summary_large_image" /><meta name="twitter:title" content="${escape(pageTitle)}" /><meta name="twitter:description" content="${escape(description)}" /><meta name="twitter:image" content="https://ohhana.ai${escape(image)}" /><meta name="twitter:image:alt" content="${escape(imageAlt)}" />`
    : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${escape(pageTitle)}</title><meta name="description" content="${escape(description)}" />${notFound ? '' : `<link rel="canonical" href="https://ohhana.ai${escape(canonical)}" />`}<meta property="og:type" content="website" /><meta property="og:site_name" content="${title}" /><meta property="og:title" content="${escape(pageTitle)}" /><meta property="og:description" content="${escape(description)}" />${notFound ? '' : `<meta property="og:url" content="https://ohhana.ai${escape(canonical)}" />`}<meta property="og:image" content="https://ohhana.ai${escape(image)}" /><meta property="og:image:alt" content="${escape(imageAlt)}" />${twitter}${snapshot.source === 'preview' || notFound || recipe?.listed === false ? '<meta name="robots" content="noindex" />' : ''}<meta name="color-scheme" content="light" /><link rel="manifest" href="/site.webmanifest" /><link rel="icon" href="/favicon.ico" sizes="32x32" /><link rel="icon" href="/favicon.svg" type="image/svg+xml" /><link rel="apple-touch-icon" href="/apple-touch-icon.png" /><link rel="preload" href="/fonts/instrument-sans-latin.woff2" as="font" type="font/woff2" crossorigin />${assets}</head><body><a class="skip-link" href="#main">Skip to content</a><header class="site-header"><a class="brand" href="/" aria-label="Ohhana home" title="${title}"><img src="/brand/ohhana.svg" alt="Ohhana" width="132" height="29" /></a><nav aria-label="Main navigation"><a href="/browse" ${path === '/browse' ? 'aria-current="page"' : ''}>Browse</a><a href="/create" ${['/create', '/upload'].includes(path) ? 'aria-current="page"' : ''}>Create</a><a href="/account" ${['/account', '/submissions'].includes(path) ? 'aria-current="page"' : ''}>Account</a></nav></header><main id="main">${body}</main><footer class="site-footer"><p>Not affiliated with Meta.</p><div class="footer-links"><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/report">Report an issue</a></div></footer></body></html>`;
}
