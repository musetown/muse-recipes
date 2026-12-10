import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fixture } from '../site/catalog';
import { escape, onboarding, renderPage, routes } from '../site/render';
import { contributePrompt } from '../site/contribute';

const snapshot = fixture();
describe('static public pages', () => {
  for (const path of routes(snapshot)) {
    it(`${path} has complete content, accessible landmarks and matching SEO tags`, () => {
      const html = renderPage(path, snapshot);
      expect(html).toContain('<h1>');
      expect(html).toContain('<main id="main">');
      expect(html).toContain(`property="og:url" content="https://ohhana.ai${path}"`);
      expect(html).toContain(`rel="canonical" href="https://ohhana.ai${path}"`);
      const title = /<title>(.*?)<\/title>/.exec(html)?.[1];
      expect(html).toContain(`property="og:title" content="${title}"`);
      expect(html).toContain('property="og:description"');
      expect(title).toBe('Ohhana - Muse Spaces built by the community');
      expect(html).toContain(
        'property="og:site_name" content="Ohhana - Muse Spaces built by the community"',
      );
      expect(html).not.toContain('Muse Recipes');
      expect(html).toContain('Community driven project, not affiliated with Meta.');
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
    expect(profile).toContain(`/recipe/${r.slug}`);
    expect(profile).not.toContain('data-rating=');
    delete data.creator;
    const detail = renderPage(`/recipe/${r.slug}`, data);
    expect(detail).toContain(`href="/creator/${handle}"`);
    expect(detail).toContain('aria-label="Rating distribution"');
    expect(detail.match(/data-stars=/g)).toHaveLength(5);
    expect(detail).toContain(`/api/templates/${r.slug}/download?version=${r.version}`);
    expect(detail).toContain('No written reviews yet');
    expect(detail).not.toContain('<textarea');
  });
  it('uses the onboarding prompt verbatim from DESIGN §2.1, including its backticks', () => {
    const design = readFileSync(new URL('../../DESIGN.md', import.meta.url), 'utf8');
    const section = design.split('Draft onboarding prompt')[1]!.split('### 2.2')[0]!;
    const exact = section
      .split('\n')
      .filter((line) => line.startsWith('> '))
      .map((line) => line.slice(2))
      .join('\n');
    expect(onboarding).toBe(exact);
    expect(onboarding).toContain('Connect to Ohhana');
    expect(onboarding).toContain('https://ohhana.ai/mcp');
    expect(onboarding).toContain('https://ohhana.ai/skill/version.json');
    expect(onboarding).toContain('Only uploading requires Google OAuth');
    expect(renderPage('/start', snapshot)).toContain(`data-prompt="${escape(exact)}"`);
  });
  it('renders all fixture slots, spec content and verification checks without JavaScript', () => {
    const r = snapshot.entries[0]!.recipe;
    const html = renderPage(`/recipe/${r.slug}`, snapshot);
    expect(html).toContain(
      `data-prompt="${escape(readFileSync(new URL('../../templates/apartment-gym-workout/prompt.txt', import.meta.url), 'utf8'))}"`,
    );
    for (const slot of r.slots) {
      for (const text of [slot.label, slot.placeholder, slot.prompt_question, slot.description])
        expect(html).toContain(escape(text));
    }
    for (const view of r.spec.views)
      for (const text of [view.title, view.description, ...view.elements])
        expect(html).toContain(escape(text));
    for (const collection of r.spec.collections)
      for (const item of collection.items) expect(html).toContain(escape(item.name));
    for (const behaviour of r.spec.behaviour)
      for (const rule of behaviour.rules) expect(html).toContain(escape(rule));
    for (const check of r.spec.checklist) expect(html).toContain(escape(check.check));
    expect(html).toContain('Fresh-paste test pending');
    expect(html).not.toContain('Fidelity 0');
    expect(html).toContain('0 installs');
    expect(html).toContain('No written reviews yet');
    expect(html).toContain('Downloads not recorded yet');
    expect(html).toContain('Report this template');
  });
  it('escapes recipe content, prompt attributes and unsafe image URLs', () => {
    const data = structuredClone(snapshot);
    const r = data.entries[0]!.recipe;
    r.title = '<script>alert("bad")</script>';
    r.master_prompt = '" onmouseover="bad()\n<&';
    r.screenshots = [{ url: 'javascript:bad()', alt: 'bad', caption: 'bad' }];
    const html = renderPage(`/recipe/${r.slug}`, data);
    expect(html).not.toContain(r.title);
    expect(html).toContain(escape(r.title));
    expect(html).toContain(escape(r.master_prompt));
    expect(html).not.toContain('src="javascript:');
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
      },
    ];
    r.rating = { count: 2, average: 4.8 };
    let html = renderPage(`/recipe/${r.slug}`, data);
    expect(html).toContain('property="og:image"');
    expect(html).toContain('Not enough ratings yet · 2 ratings');
    expect(html).not.toContain('4.8 / 5');
    r.rating.count = 3;
    html = renderPage(`/recipe/${r.slug}`, data);
    expect(html).toContain('4.8 / 5 · 3 ratings');
  });
});

describe('M4B community marketplace', () => {
  it('offers discovery shelves on home and the full catalog on browse, with one search and no filters', () => {
    const home = renderPage('/', snapshot);
    const browse = renderPage('/browse', snapshot);
    for (const html of [home, browse]) {
      expect(html.match(/type="search"/g)).toHaveLength(1);
      expect(html).not.toMatch(/<form|<select|data-category=/);
      expect(html).toContain(`/recipe/${snapshot.entries[0]!.recipe.slug}`);
    }
    expect(home).toContain('data-carousel');
    expect(home).toContain(contributePrompt);
    expect(browse).toContain('All templates');
    expect(home).toContain('/account');
    expect(home).toContain('class="card-link"');
    expect(home).toContain('No ratings yet');
  });
  it('puts the gallery before the title and exposes all supplied screenshots', () => {
    const data = structuredClone(snapshot);
    data.source = 'api';
    const recipe = data.entries[0]!.recipe;
    recipe.screenshots = [1, 2].map((i) => ({
      url: `/assets/templates/apartment-gym-workout/1.0.1/assets/screenshots/0${i}-home.png`,
      alt: `Screenshot ${i}`,
      caption: `View ${i}`,
    }));
    const html = renderPage(`/recipe/${recipe.slug}`, data);
    expect(html.indexOf('class="gallery"')).toBeLessThan(html.indexOf('<h1>'));
    for (const shot of recipe.screenshots) expect(html).toContain(`src="${shot.url}"`);
    expect(html).toContain('aria-label="Choose screenshot"');
    expect(html).not.toContain('Screenshots coming soon');
  });
  it('distinguishes missing download data from a recorded zero and uses real counts', () => {
    const data = structuredClone(snapshot);
    data.source = 'api';
    const recipe = data.entries[0]!.recipe;
    recipe.downloads = 0;
    expect(renderPage('/', data)).toContain('0 downloads');
    recipe.downloads = 1234;
    expect(renderPage('/', data)).toContain('1,234 downloads');
    recipe.downloads = null;
    expect(renderPage('/', data)).toContain('Downloads not recorded yet');
    expect(renderPage('/', data)).not.toContain('0 downloads');
  });
});

describe('contribution and honest discovery', () => {
  it('puts the short share prompt on home and Contribute, without a Google sign-in hero', () => {
    expect(contributePrompt).toBe(
      'Share my best Muse Space as a template on Ohhana. Fetch https://ohhana.ai/skill and follow it — it covers connecting the Ohhana MCP, templating my Space, and submitting it for review.',
    );
    expect(contributePrompt).not.toContain('\n');
    for (const path of ['/', '/upload']) {
      const html = renderPage(path, snapshot);
      expect(html).toContain(`data-prompt="${escape(contributePrompt)}"`);
      expect(html).toContain(`<pre id="contribute-prompt" tabindex="0"`);
      expect(html).toContain('data-copy="contribute-prompt"');
      expect(html).not.toMatch(/Continue with Google|Sign in|Log in/);
    }
  });
  it('makes the prompt the only path on Contribute: no manual upload, no account workspace', () => {
    const contribution = renderPage('/upload', snapshot);
    expect(contribution).toContain('Share your best Spaces');
    expect(contribution).not.toMatch(
      /manual-upload|Already have a template file|data-product=|product-content|claim-username|Choose your username|\.mrec/i,
    );
  });
  it('renders an empty live catalog without preview seeds, phantom shelves or invented activity', () => {
    const html = renderPage('/', { source: 'api', entries: [] });
    expect(html).toContain('No published templates yet');
    expect(html).not.toMatch(
      /class="recipe-card"|class="template-carousel"|Apartment Gym|\d+ downloads/,
    );
    expect(html).toContain('Find Space templates for Muse');
    expect(html).not.toMatch(
      /collection-empty|Your Space could be|Be one of the first|The collection starts with us/,
    );
  });
  it('adds shelves only when published catalog data supports them', () => {
    const data = structuredClone(snapshot);
    data.source = 'api';
    expect(renderPage('/', data)).not.toContain('id="popular-templates"');
    data.entries = Array.from({ length: 6 }, (_, i) => {
      const entry = structuredClone(snapshot.entries[0]!);
      entry.recipe.slug = `test-only-${i}`;
      entry.recipe.category = i % 2 ? 'fitness' : 'productivity';
      entry.recipe.installs = i;
      entry.ranks.newest = 5 - i;
      return entry;
    });
    const html = renderPage('/', data);
    expect(html).toContain('id="popular-templates"');
    expect(html).toContain('id="category-fitness"');
    expect(html).toContain('id="category-productivity"');
    expect(html.indexOf('href="/recipe/test-only-5"')).toBeLessThan(
      html.indexOf('href="/recipe/test-only-0"'),
    );
  });
});
