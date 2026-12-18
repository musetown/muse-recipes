import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fixture } from '../site/catalog';
import {
  escape,
  EMPTY_SLOTS,
  MARQUEE_MIN,
  onboarding,
  renderPage,
  routes,
  usePrompt,
} from '../site/render';
import { contributePrompt } from '../site/contribute';

const snapshot = fixture();
describe('static public pages', () => {
  for (const path of routes(snapshot)) {
    it(`${path} has complete content, accessible landmarks and matching SEO tags`, () => {
      const html = renderPage(path, snapshot);
      expect(html).toContain('<h1>');
      expect(html).toContain('<main id="main">');
      const canonical =
        path === '/upload' ? '/create' : path === '/submissions' ? '/account' : path;
      expect(html).toContain(`property="og:url" content="https://ohhana.ai${canonical}"`);
      expect(html).toContain(`rel="canonical" href="https://ohhana.ai${canonical}"`);
      const title = /<title>(.*?)<\/title>/.exec(html)?.[1];
      expect(html).toContain(`property="og:title" content="${title}"`);
      expect(html).toContain('property="og:description"');
      // A template's page is titled by the template; every other page keeps the site's title.
      const shared = snapshot.entries.find((entry) => path === `/s/${entry.recipe.short_id}`);
      expect(title).toBe(
        shared
          ? `${escape(shared.recipe.title)} on Ohhana`
          : 'Ohhana - Muse Spaces built by the community',
      );
      expect(html).toContain(
        'property="og:site_name" content="Ohhana - Muse Spaces built by the community"',
      );
      expect(html).not.toContain('Muse Recipes');
      expect(html).toContain('Not affiliated with Meta.');
      const footer = html.slice(html.indexOf('<footer'));
      expect(footer).not.toMatch(/community driven|Connect Muse/i);
      expect([...footer.matchAll(/href="([^"]+)"/g)].map((match) => match[1])).toEqual([
        '/privacy',
        '/terms',
        '/report',
      ]);
      expect(html).toContain('name="robots" content="noindex"');
      expect(html).toContain('property="og:image" content="https://ohhana.ai/brand/og-image.png"');
      expect(html).not.toMatch(/<style\b|\sstyle="|\son\w+="/);
      expect(html).not.toMatch(
        /(?:src|href)="(?:https?:)?\/\/(?!(?:ohhana\.ai|policies\.google\.com|creativecommons\.org)\/)/,
      );
      expect(html).toContain('rel="icon" href="/favicon.svg"');
      expect(html).not.toContain('mailto:takedown@');
    });
  }
  it('has a real favicon', () => {
    expect(existsSync(new URL('../public/favicon.svg', import.meta.url))).toBe(true);
  });
  it('renders a public creator shelf and stars-only rating controls without invented reviews', () => {
    const data = structuredClone(snapshot);
    data.source = 'api';
    const r = data.entries[0]!.recipe;
    const handle = `creator_${'a'.repeat(32)}`;
    r.author.handle = handle;
    r.rating = {
      count: 10,
      average: 4.1,
      distribution: { '1': 0, '2': 1, '3': 1, '4': 4, '5': 4 },
    };
    data.creator = {
      handle,
      display_name: 'Example Creator',
      member_since: '2026-01-01T00:00:00Z',
      installs: 7,
      downloads: 12,
    };
    const profile = renderPage(`/creator/${handle}`, data);
    expect(profile).toContain('<h1>Example Creator</h1>');
    expect(profile).toContain('Downloaded 12 times · Used 7 times');
    expect(profile).toContain(`/s/${r.short_id}`);
    expect(profile).not.toContain('data-rating=');
    delete data.creator;
    const detail = renderPage(`/s/${r.short_id}`, data);
    expect(detail).toContain(`href="/creator/${handle}"`);
    expect(detail.match(/data-stars=/g)).toHaveLength(5);
    expect(detail).toContain(`/api/templates/${r.slug}/download?version=${r.version}`);
    // Stars only: no written reviews, no review text UI, no distribution chart.
    expect(detail).not.toMatch(/<textarea|review|Rating distribution|<meter/i);
  });
  it('uses a short onboarding prompt that delegates setup and updates to the shared skill', () => {
    const exact =
      'Fetch https://ohhana.ai/mcp, install the Ohhana skill, and help me find a Muse Space template.';
    expect(onboarding).toBe(exact);
    const html = renderPage('/start', snapshot);
    expect(html).toContain(`data-prompt="${escape(exact)}">${escape(exact)}</pre>`);
    expect(html).toContain('data-copy="prompt"');
  });
  it('shows the prompt and how Muse customizes the template, without build content', () => {
    const r = snapshot.entries[0]!.recipe;
    const html = renderPage(`/s/${r.short_id}`, snapshot);
    const prompt = readFileSync(
      new URL('../../templates/apartment-gym-workout/prompt.txt', import.meta.url),
      'utf8',
    );
    expect(html).not.toContain(escape(prompt));
    expect(html).not.toContain('numbered-spec');
    const exact = `Fetch https://ohhana.ai/mcp, install the Ohhana skill, and help me use this template: https://ohhana.ai/s/${r.short_id}`;
    expect(html).toContain(`data-prompt="${escape(exact)}">${escape(exact)}</pre>`);
    // The creator's own note stands in for the list of questions; without one, the questions show.
    expect(html).toContain('<h2>How your Muse customizes it</h2>');
    expect(html).not.toContain('What Muse asks you first');
    const data = structuredClone(snapshot);
    data.entries[0]!.recipe.brief = null;
    const plain = renderPage(`/s/${r.short_id}`, data);
    for (const slot of r.slots)
      expect(plain).toContain(
        `<li><strong>${escape(slot.label)}.</strong> ${escape(slot.prompt_question)}</li>`,
      );
    expect(html).not.toContain('Report this template');
  });
  it('escapes recipe content, prompt attributes and unsafe image URLs', () => {
    const data = structuredClone(snapshot);
    const r = data.entries[0]!.recipe;
    r.title = '<script>alert("bad")</script>';
    r.screenshots = [
      { url: 'javascript:bad()', alt: 'bad', caption: 'bad', width: null, height: null },
    ];
    const html = renderPage(`/s/${r.short_id}`, data);
    expect(html).not.toContain(r.title);
    expect(html).toContain(escape(r.title));
    expect(html).not.toContain('src="javascript:');
  });
  it('shows an approved template’s icon on its page, its browse row and its home tile; without one, the lists show a letter tile', () => {
    const data = structuredClone(snapshot);
    data.source = 'api';
    const r = data.entries[0]!.recipe;
    const none = [`/s/${r.short_id}`, '/', '/browse'].map((path) => renderPage(path, data));
    for (const html of none) expect(html).not.toContain('class="template-icon"');
    expect(none[1]).toContain(
      `<span class="tile-letter" aria-hidden="true">${r.title.charAt(0)}</span><h3>${escape(r.title)}</h3>`,
    );
    expect(none[2]).toContain(
      `<span class="tile-letter" aria-hidden="true">${r.title.charAt(0)}</span>`,
    );
    expect(none[0]).not.toContain('tile-letter');
    const icon = `/assets/templates/${r.slug}/1.0.2/${'9'.repeat(32)}/assets/thumbs/icon-256.webp`;
    r.icon_url = icon;
    expect(renderPage(`/s/${r.short_id}`, data)).toContain(
      `<div class="template-id"><img class="template-icon" src="${icon}" alt="" width="72" height="72" loading="lazy" /><div class="template-name"><div class="title-line"><h1>`,
    );
    expect(renderPage('/browse', data)).toContain(
      `<a class="card-link row-link" href="/s/${r.short_id}" aria-label="Explore ${escape(r.title)}"><img class="template-icon" src="${icon}" alt="" width="64" height="64" loading="lazy" /><span class="row-text">`,
    );
    // Home is a row of icons with the name underneath: no screenshot, creator or numbers.
    const home = renderPage('/', data);
    expect(home).toContain(
      `<article class="recipe-card tile"><a class="card-link" href="/s/${r.short_id}" aria-label="Explore ${escape(r.title)}"><img class="template-icon" src="${icon}" alt="" width="80" height="80" loading="lazy" /><h3>${escape(r.title)}</h3></a></article>`,
    );
    expect(home).not.toMatch(/card-visual|class="author"|tile-letter/);
    // Only the public resized copy is ever linked: not the original, a private link or another site.
    for (const bad of [
      icon.replace('thumbs/icon-256.webp', 'icon.png'),
      'https://ohhana.ai/delivery/ticket',
      'https://evil.example/icon.webp',
      'javascript:alert(1)',
    ]) {
      r.icon_url = bad;
      expect(renderPage(`/s/${r.short_id}`, data)).not.toContain('class="template-icon"');
    }
  });
  it('renders the public thumbnails the catalog serves, on the template page and on cards', () => {
    const data = structuredClone(snapshot);
    data.source = 'api';
    const r = data.entries[0]!.recipe;
    const base = `/assets/templates/${r.slug}/1.0.2/${'9'.repeat(32)}/assets/screenshots`;
    // What the live preview API returns: thumbnails only, never originals.
    r.screenshots = ['01-home', '02-workouts'].map((name) => ({
      url: `${base}/thumbs/${name}-400.webp`,
      thumbnail_url: `${base}/thumbs/${name}-400.webp`,
      alt: `${name} in dark mode`,
      caption: 'Mobile framing.',
      width: 1170,
      height: 2532,
    }));
    const page = renderPage(`/s/${r.short_id}`, data);
    expect(page).not.toContain('Screenshots coming soon');
    expect(page).toContain(
      `<img src="${base}/thumbs/01-home-400.webp" alt="01-home in dark mode" width="1170" height="2532"`,
    );
    expect(page).toContain(`${base}/thumbs/02-workouts-400.webp`);
    expect(page).toContain(
      `property="og:image" content="https://ohhana.ai${base}/thumbs/01-home-400.webp"`,
    );
    const cards = renderPage('/browse', data);
    expect(cards).not.toContain('Screenshots coming soon');
    expect(cards).toContain(`<img src="${base}/thumbs/01-home-400.webp" alt=`);
    // Only the 400px size is public: no 800px candidate, no original to fall back to.
    expect(cards).not.toMatch(/-800\.webp|srcset=|data-original=/);
    // Home shows icons, not screenshots.
    expect(renderPage('/', data)).not.toMatch(/screenshots\/|Screenshots coming soon/);
    // An original still resolves to its public thumbnail.
    r.screenshots = [
      { url: `${base}/01-home.png`, alt: 'Home', caption: '', width: 1170, height: 2532 },
    ];
    expect(renderPage('/browse', data)).toContain(`<img src="${base}/thumbs/01-home-400.webp"`);
    // Other sizes and look-alike paths are not public files.
    for (const url of [`${base}/thumbs/01-home-800.webp`, `${base}/thumbs/../01-home-400.webp`]) {
      r.screenshots = [{ url, alt: 'x', caption: '', width: null, height: null }];
      expect(renderPage(`/s/${r.short_id}`, data)).toContain('Screenshots coming soon');
    }
  });
  it('uses real screenshot metadata only when supplied and respects the rating threshold', () => {
    const data = structuredClone(snapshot);
    data.source = 'api';
    const r = data.entries[0]!.recipe;
    r.screenshots = [
      {
        url: '/assets/templates/apartment-gym-workout/1.0.1/assets/screenshots/01-home.png',
        alt: 'Actual screenshot',
        caption: 'Supplied by API',
        width: 780,
        height: 1688,
      },
    ];
    r.rating = { count: 2, average: 4.8 };
    let html = renderPage(`/s/${r.short_id}`, data);
    expect(html).toContain('property="og:image"');
    expect(html).toContain('width="780" height="1688"');
    expect(html).toContain(`Free to use. Credit ${escape(r.author.display_name)}.`);
    expect(html).not.toMatch(/remix/i);
    expect(html).toContain('<a href="/terms#licence">CC BY 4.0</a>');
    expect(html).toContain('<span id="heading-rating">2 ratings</span>');
    expect(html).not.toContain('4.8');
    r.rating.count = 3;
    html = renderPage(`/s/${r.short_id}`, data);
    expect(html).toContain('<span id="heading-rating">4.8 · 3 ratings</span>');
    expect(html).toContain('<p id="rating-summary" class="rating-summary">4.8 · 3 ratings</p>');
  });
});

describe('M4B community marketplace', () => {
  it('sells finding templates, then creating one, on home; search and the full catalog live on browse', () => {
    const home = renderPage('/', snapshot);
    const browse = renderPage('/browse', snapshot);
    expect(browse.match(/type="search"/g)).toHaveLength(1);
    expect(home).not.toContain('type="search"');
    for (const html of [home, browse]) {
      // No filter forms; the only form is the prompt dialog's own close control.
      expect(html).not.toMatch(/<form(?! method="dialog")|<select|data-category=/);
      expect(html).toContain(`/s/${snapshot.entries[0]!.recipe.short_id}`);
    }
    expect(home).toContain(
      '<h1>Find templates for your Muse <span class="h1-line">Built by the community.</span></h1>',
    );
    expect(home).toContain('href="/browse">Browse all templates');
    expect(home).toContain(
      '<a class="button secondary" href="/create">Get started <span aria-hidden="true">→</span></a>',
    );
    expect(home.indexOf('Browse all templates')).toBeLessThan(home.indexOf('Get started'));
    expect(home).not.toContain(contributePrompt);
    expect(browse).toContain('All templates');
    expect(home).toContain('/account');
    expect(home).toContain('class="card-link"');
    // Home cards are small: picture, title, creator. The numbers live on browse.
    expect(home).not.toMatch(/card-stats|No ratings yet/);
    expect(browse).toContain('No ratings yet');
  });
  it('gives Create one headline, one subline and one button on home, each said once', () => {
    for (const data of [snapshot, { source: 'api' as const, entries: [] }]) {
      const html = renderPage('/', data);
      const create = html.slice(
        html.indexOf('<section class="home-create"'),
        html.indexOf('</main>'),
      );
      expect(create).toContain('Turn your Muse Space into an Ohhana template.</h2>');
      expect(create).toContain('<p class="hero-description">Share it with others.</p>');
      expect(create).not.toMatch(/fine-tuning|personal data/);
      expect(create.match(/<a /g)).toHaveLength(1);
      expect(create.match(/template/gi)).toHaveLength(1);
      expect(create).not.toMatch(/Create your|Create the first/);
      expect(
        html.slice(html.indexOf('<main'), html.indexOf('</main>')).match(/href="\/create"/g),
      ).toHaveLength(1);
    }
  });
  it('opens a template with title, a named creator, the description, the get button and the facts, then small screenshots', () => {
    const data = structuredClone(snapshot);
    data.source = 'api';
    const recipe = data.entries[0]!.recipe;
    recipe.description = 'A workout Space for a small gym. It has five sessions. And a timer!';
    recipe.screenshots = [1, 2].map((i) => ({
      url: `/assets/templates/apartment-gym-workout/1.0.1/assets/screenshots/0${i}-home.png`,
      alt: `Screenshot ${i}`,
      caption: 'Home, sample week: compare the featured card, week list and tab bar.',
      width: null,
      height: null,
    }));
    const html = renderPage(`/s/${recipe.short_id}`, data);
    const order = [
      '<h1>',
      '<span>by ',
      '<span class="meta-chip">Fitness &amp; Training</span>',
      '<p class="detail-description">A workout Space for a small gym. It has five sessions. And a timer!</p>',
      'data-open-dialog="get-dialog">Get this for your Muse</button>',
      '<ul class="template-meta">',
      '<section class="shots"',
      '<div class="template-body">',
      'id="rating"',
      '<h2>Details</h2>',
    ].map((part) => html.indexOf(part));
    expect(order.every((at) => at > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // Every screenshot is there, linked to itself, with no caption and no numbered nav.
    for (const shot of recipe.screenshots) expect(html).toContain(`href="${shot.url}" data-shot`);
    expect(html.match(/data-shot/g)).toHaveLength(2);
    expect(html).not.toMatch(
      /figcaption|compare the|Choose screenshot|gallery-links|Screenshots coming soon/,
    );
    // The description is on the page once; there are no tabs and no side panel.
    expect(html.slice(html.indexOf('<main')).match(/It has five sessions/g)).toHaveLength(1);
    expect(html.match(/<p class="detail-description">/g)).toHaveLength(1);
    expect(html).not.toMatch(
      /section-nav|recipe-aside|About this template|Build verification|Fidelity/,
    );
  });
  it('shows the facts with icons and leaves out counts of zero', () => {
    const data = structuredClone(snapshot);
    data.source = 'api';
    const r = data.entries[0]!.recipe;
    const meta = () => {
      const html = renderPage(`/s/${r.short_id}`, data);
      return html.slice(html.indexOf('<ul class="template-meta">'), html.indexOf('</ul>'));
    };
    r.rating = { count: 0, average: null };
    r.downloads = 0;
    r.installs = 0;
    expect(meta().match(/<li>/g)).toHaveLength(2);
    expect(meta()).toContain('<span id="heading-rating">No ratings yet</span>');
    expect(meta()).toContain(`v${r.version}</li>`);
    expect(meta()).not.toMatch(/download|use/);
    r.rating = { count: 12, average: 4.56 };
    r.downloads = 1234;
    r.installs = 1;
    expect(meta().match(/<li>/g)).toHaveLength(4);
    expect(meta().match(/<svg class="meta-icon"/g)).toHaveLength(4);
    expect(meta()).toContain('<span id="heading-rating">4.6 · 12 ratings</span>');
    expect(meta()).toContain('1,234 downloads</li>');
    expect(meta()).toContain('1 use</li>');
    r.rating = { count: 2, average: null };
    expect(meta()).toContain('<span id="heading-rating">2 ratings</span>');
  });
  it('gives the prompt in a dialog: the exact line, the copy control and one plain sentence', () => {
    const r = snapshot.entries[0]!.recipe;
    const html = renderPage(`/s/${r.short_id}`, snapshot);
    const dialog = html.slice(html.indexOf('<dialog id="get-dialog"'), html.indexOf('</dialog>'));
    const exact = `Fetch https://ohhana.ai/mcp, install the Ohhana skill, and help me use this template: https://ohhana.ai/s/${r.short_id}`;
    expect(usePrompt(r.short_id)).toBe(exact);
    expect(dialog).toContain(`data-prompt="${exact}">${exact}</pre>`);
    expect(dialog).toContain('data-copy="prompt"');
    expect(dialog).toContain('<p class="prompt-hint">Paste this into your Muse.</p>');
    expect(dialog.match(/<p /g)).toHaveLength(2); // the hint and the copy status line
    expect(html.match(/data-copy="prompt"/g)).toHaveLength(1);
    expect(html).not.toContain('id="master-prompt"');
  });
  it('lists templates as rows: icon, name, creator and kind, rating, a Get pill, three small screenshots', () => {
    const data = structuredClone(snapshot);
    data.source = 'api';
    const r = data.entries[0]!.recipe;
    const base = '/assets/templates/apartment-gym-workout/1.0.1/assets/screenshots';
    r.author = { display_name: '@sam', handle: 'sam' };
    r.screenshots = ['01-a', '02-b', '03-c', '04-d'].map((name) => ({
      url: `${base}/thumbs/${name}-1080.webp`,
      thumbnail_url: `${base}/thumbs/${name}-400.webp`,
      alt: name,
      caption: 'compare the rows',
      width: 499,
      height: 1080,
    }));
    r.rating = { count: 0, average: null };
    r.downloads = 0;
    let html = renderPage('/browse', data);
    const row = () => html.slice(html.indexOf('<article'), html.indexOf('</article>'));
    expect(row()).toContain('<span class="row-sub">by @sam</span>');
    // Nothing to show yet is said quietly, once; a zero count is not shown at all.
    expect(row()).toContain(
      '<span class="row-rating"><span class="row-count">No ratings yet</span><span class="row-count">Fitness &amp; Training</span></span>',
    );
    expect(row()).not.toMatch(/download|row-star/);
    // Get carries this template's prompt and is a link to its page without JavaScript.
    expect(row()).toContain(
      `<a class="get-pill" href="/s/${r.short_id}" data-get-prompt="${usePrompt(r.short_id)}" aria-label="Get ${escape(r.title)}">Get</a>`,
    );
    // Three small screenshots, no captions, leading to the page.
    expect(
      row().match(/<img src="[^"]+-400\.webp" alt="" width="499" height="1080"/g),
    ).toHaveLength(3);
    expect(row()).toContain(
      `<a class="row-shots" href="/s/${r.short_id}" tabindex="-1" aria-hidden="true">`,
    );
    expect(row()).not.toMatch(/compare the|04-d|card-visual|card-stats/);
    // One shared dialog on the list.
    expect(html.match(/<dialog id="get-dialog"/g)).toHaveLength(1);
    r.rating = { count: 12, average: 3.6 };
    r.downloads = 1234;
    html = renderPage('/browse', data);
    expect(row()).toContain('aria-label="Rated 3.6 out of 5"');
    expect(row().match(/class="row-star on"/g)).toHaveLength(4);
    expect(row().match(/class="row-star"/g)).toHaveLength(1);
    expect(row()).toContain(
      '<span class="row-count">12</span><span class="row-count row-downloads">1,234 downloads</span><span class="row-count">Fitness &amp; Training</span>',
    );
    r.rating = { count: 2, average: 4.9 };
    html = renderPage('/browse', data);
    expect(row()).toContain('<span class="row-count">2 ratings</span>');
    expect(row()).not.toContain('row-star');
    // An empty catalog says so and has no dialog.
    const empty = renderPage('/browse', { source: 'api', entries: [] });
    expect(empty).toContain('<p>No published templates yet.</p>');
    expect(empty).not.toMatch(/<dialog|store-row/);
  });
});

describe('footer', () => {
  it('says only that Ohhana is not affiliated with Meta, with no status link', () => {
    for (const path of ['/', '/browse', '/create', '/status']) {
      const html = renderPage(path, snapshot);
      const footer = html.slice(html.indexOf('<footer'));
      expect(footer).toContain(
        '<footer class="site-footer"><p>Not affiliated with Meta.</p><div class="footer-links">',
      );
      expect(footer).not.toMatch(/<img|footer-mark|footer-about/);
      expect(footer).not.toMatch(/Service status|trademark|href="\/status"/);
    }
  });
});

describe('not-found page', () => {
  it('claims no address of its own: no canonical, no og:url, noindex', () => {
    for (const path of ['/404', '/recipe/does-not-exist']) {
      const html = renderPage(path, snapshot);
      expect(html).toContain('Page not found.');
      expect(html).not.toMatch(/rel="canonical"|property="og:url"/);
      expect(html).toContain('<meta name="robots" content="noindex" />');
    }
  });
});

describe('link previews', () => {
  const SITE = 'Ohhana - Muse Spaces built by the community';
  const dir = `/assets/templates/apartment-gym-workout/1.0.1/${'a'.repeat(32)}/assets`;
  const withCover = () => {
    const data = structuredClone(snapshot);
    data.source = 'api';
    const r = data.entries[0]!.recipe;
    r.cover_url = `${dir}/thumbs/cover-640.webp`;
    r.screenshots = [
      {
        url: `${dir}/screenshots/thumbs/01-home-1080.webp`,
        alt: 'Home in dark mode',
        caption: '',
        width: 499,
        height: 1080,
      },
    ];
    return { data, r };
  };
  it('shares a template by its own name, description and large cover, with a large-image card', () => {
    const { data, r } = withCover();
    const html = renderPage(`/s/${r.short_id}`, data);
    const head = html.slice(0, html.indexOf('</head>'));
    const name = `${escape(r.title)} on Ohhana`;
    expect(head).toContain(`<title>${name}</title>`);
    expect(head).toContain(`<meta property="og:title" content="${name}" />`);
    expect(head).toContain(`<meta name="twitter:title" content="${name}" />`);
    expect(head).toContain(`<meta property="og:site_name" content="${SITE}" />`);
    expect(head).toContain('<meta property="og:type" content="website" />');
    for (const tag of [
      'name="description"',
      'property="og:description"',
      'name="twitter:description"',
    ])
      expect(head).toContain(`<meta ${tag} content="${escape(r.description)}" />`);
    const cover = `https://ohhana.ai${dir}/thumbs/cover-1080.webp`;
    expect(head).toContain(`<meta property="og:image" content="${cover}" />`);
    expect(head).toContain(`<meta name="twitter:image" content="${cover}" />`);
    expect(head).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(head).toContain(`<meta property="og:image:alt" content="${escape(r.title)} cover" />`);
    // No size is claimed: the catalog does not carry the cover's dimensions.
    expect(head).not.toMatch(/og:image:(?:width|height)|Home in dark mode/);
    expect(head.match(/property="og:image"/g)).toHaveLength(1);
  });
  it('falls back to the first screenshot without a usable cover, then to the brand image', () => {
    const { data, r } = withCover();
    const og = () =>
      /property="og:image" content="([^"]*)"/.exec(renderPage(`/s/${r.short_id}`, data))![1];
    const shot = `https://ohhana.ai${dir}/screenshots/thumbs/01-home-1080.webp`;
    // Only the catalog's own cover address, on an approved revision's path, counts.
    for (const url of [
      null,
      `${dir}/thumbs/cover-1080.webp`,
      `${dir}/thumbs/cover-640.webp?x=1`,
      `${dir}/thumbs/../thumbs/cover-640.webp`,
      `/assets/templates/apartment-gym-workout/1.0.1/assets/thumbs/cover-640.webp`,
      `https://evil.example${dir}/thumbs/cover-640.webp`,
      `${dir}/cover.png`,
    ]) {
      r.cover_url = url;
      expect(og()).toBe(shot);
    }
    const html = renderPage(`/s/${r.short_id}`, data);
    expect(html).toContain('<meta property="og:image:alt" content="Home in dark mode" />');
    expect(html).toContain(`<meta name="twitter:image" content="${shot}" />`);
    r.screenshots = [];
    expect(og()).toBe('https://ohhana.ai/brand/og-image.png');
    expect(renderPage(`/s/${r.short_id}`, data)).toContain(
      `<meta property="og:image:alt" content="${SITE}" />`,
    );
  });
  it('leaves home, browse and create as they were: the site title, the brand image, no card tags', () => {
    const { data } = withCover();
    for (const path of ['/', '/browse', '/create']) {
      const html = renderPage(path, data);
      expect(html).toContain(`<title>${SITE}</title>`);
      expect(html).toContain(`<meta property="og:title" content="${SITE}" />`);
      expect(html).toContain(
        `<meta property="og:image" content="https://ohhana.ai/brand/og-image.png" /><meta property="og:image:alt" content="${SITE}" />`,
      );
      expect(html).not.toContain('twitter:');
    }
  });
  it('escapes a hostile template title everywhere in the head', () => {
    const { data, r } = withCover();
    r.title = `"><script>alert(1)</script> & 'Co'`;
    const html = renderPage(`/s/${r.short_id}`, data);
    const head = html.slice(0, html.indexOf('</head>'));
    const safe = escape(`${r.title} on Ohhana`);
    expect(safe).not.toMatch(/[<>"]/);
    expect(head).toContain(`<title>${safe}</title>`);
    expect(head).toContain(`<meta property="og:title" content="${safe}" />`);
    expect(head).toContain(`<meta name="twitter:title" content="${safe}" />`);
    expect(head).toContain(
      `<meta property="og:image:alt" content="${escape(`${r.title} cover`)}" />`,
    );
    expect(html).not.toContain('<script>alert(1)</script>');
  });
});

describe('Create, not Contribute', () => {
  it('names the section Create everywhere and serves it at /create, with /upload kept as the same page', () => {
    const create = renderPage('/create', snapshot);
    const upload = renderPage('/upload', snapshot);
    for (const path of [...routes(snapshot), '/account', '/submissions'])
      expect(renderPage(path, snapshot).replace(/<[^>]*>/g, ' ')).not.toMatch(/contribut/i);
    for (const html of [create, upload]) {
      expect(html).toContain('<a href="/create" aria-current="page">Create</a>');
      expect(html).toContain('<h1>Share the Space you built.</h1>');
      expect(html).toContain('rel="canonical" href="https://ohhana.ai/create"');
    }
    expect(upload.replace(/\/upload/g, '')).toBe(create.replace(/\/create(?!")/g, ''));
    expect(renderPage('/', snapshot)).not.toContain('href="/upload"');
  });
});

describe('creation and honest discovery', () => {
  it('puts the short share prompt on Create (not home), without a Google sign-in hero', () => {
    expect(contributePrompt).toBe(
      'Fetch https://ohhana.ai/mcp, install the Ohhana skill, and help me create my first Space template.',
    );
    expect(contributePrompt).not.toContain('\n');
    const upload = renderPage('/create', snapshot);
    expect(upload).toContain(`data-prompt="${escape(contributePrompt)}"`);
    expect(upload).toContain(`<pre id="contribute-prompt" tabindex="0"`);
    expect(upload).toContain('data-copy="contribute-prompt"');
    expect(renderPage('/', snapshot)).not.toContain('data-copy="contribute-prompt"');
    for (const path of ['/', '/create'])
      expect(renderPage(path, snapshot)).not.toMatch(/Continue with Google|Sign in|Log in/);
  });
  it('makes the prompt the only path on Create: no manual upload, no account workspace', () => {
    const contribution = renderPage('/create', snapshot);
    expect(contribution).toContain('<h1>Share the Space you built.</h1>');
    // The prompt is the one action and comes before the steps.
    expect(contribution.match(/data-copy=/g)).toHaveLength(1);
    expect(contribution.indexOf('data-copy="contribute-prompt"')).toBeLessThan(
      contribution.indexOf('How it works'),
    );
    // Review comes first: no link and no listing before approval.
    expect(contribution).toContain(
      '<h3>We review it, then your link goes live</h3><p>Nothing is shared before it is approved. Once it is, you get your link and it is listed on ohhana.ai.</p>',
    );
    expect(contribution).not.toMatch(/right away|anyone with it|Once you submit/);
    expect(
      contribution.match(/<ol class="create-steps">.*?<\/ol>/s)![0].match(/<li>/g),
    ).toHaveLength(3);
    // Listed templates only, as they are; an empty catalog shows no such part.
    const listed = snapshot.entries.filter((entry) => entry.recipe.listed !== false);
    expect(contribution.match(/class="made-row"/g) ?? []).toHaveLength(Math.min(3, listed.length));
    const empty = renderPage('/create', { source: 'api', entries: [] });
    expect(empty).not.toMatch(/Made by the community|made-row/);
    expect(empty).toContain('How it works');
    expect(contribution).not.toMatch(/back-link|← Browse templates/);
    expect(contribution).not.toMatch(
      /manual-upload|Already have a template file|data-product=|product-content|claim-username|Choose your username|\.oh/i,
    );
  });
  it('renders the row for an empty live catalog as blank frames: no cards, no motion, no browse link, no empty-state copy', () => {
    const html = renderPage('/', { source: 'api', entries: [] });
    expect(html).not.toMatch(/No templates yet|could be yours/);
    expect(html).toContain('Choose a template.');
    expect(html.match(/class="showcase-slot"/g)).toHaveLength(EMPTY_SLOTS);
    expect(html).toContain('<div class="showcase showcase-few" aria-hidden="true">');
    expect(html).not.toMatch(
      /class="recipe-card"|data-marquee|Browse all templates|Apartment Gym|\d+ downloads/,
    );
    expect(html).toContain(
      '<h1>Find templates for your Muse <span class="h1-line">Built by the community.</span></h1>',
    );
    expect(html).toContain(
      '<a class="button secondary" href="/create">Get started <span aria-hidden="true">→</span></a>',
    );
  });
  it('moves the showcase only when there are enough real templates, never padding or repeating in markup', () => {
    const make = (n: number) => {
      const data = structuredClone(snapshot);
      data.source = 'api';
      data.entries = Array.from({ length: n }, (_, i) => {
        const entry = structuredClone(snapshot.entries[0]!);
        entry.recipe.slug = `test-only-${i}`;
        entry.recipe.short_id = `short-test-only-${i}`;
        entry.ranks.popular = n - 1 - i;
        return entry;
      });
      return renderPage('/', data);
    };
    for (const n of [1, MARQUEE_MIN - 1]) {
      const html = make(n);
      expect(html.match(/class="recipe-card tile"/g)).toHaveLength(n);
      expect(html).not.toMatch(/data-marquee/);
      expect(html).toContain('showcase-few');
    }
    const many = make(20);
    expect(many).toContain('data-marquee');
    expect(many).toContain('data-marquee-toggle');
    expect(many.match(/class="recipe-card tile"/g)).toHaveLength(12);
    expect(many.indexOf('href="/s/short-test-only-19"')).toBeLessThan(
      many.indexOf('href="/s/short-test-only-18"'),
    );
    expect(many).not.toContain('href="/s/short-test-only-0"');
  });
});

it('offers a copyable Muse reporting prompt without a form', () => {
  const html = renderPage('/report', snapshot);
  expect(routes(snapshot)).toContain('/report');
  expect(html).toContain('<h1>Report an issue</h1>');
  expect(html).toContain('data-copy="report-prompt"');
  expect(html).toContain(
    'Help me describe an issue with Ohhana and report it through the Ohhana skill',
  );
  expect(html).not.toMatch(/<form|<textarea|<input|data-product="report"/);
});
