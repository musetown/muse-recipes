import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fixture } from '../site/catalog';
import { escape, onboarding, renderPage, routes } from '../site/render';

const snapshot = fixture();
describe('static public pages', () => {
  for (const path of routes(snapshot)) {
    it(`${path} has complete content, accessible landmarks and matching SEO tags`, () => {
      const html = renderPage(path, snapshot);
      expect(html).toContain('<h1>');
      expect(html).toContain('<main id="main">');
      expect(html).toContain(`property="og:url" content="https://muse-recipes.com${path}"`);
      expect(html).toContain(`rel="canonical" href="https://muse-recipes.com${path}"`);
      const title = /<title>(.*?)<\/title>/.exec(html)?.[1];
      expect(html).toContain(`property="og:title" content="${title}"`);
      expect(html).toContain('property="og:description"');
      expect(html).toContain('name="robots" content="noindex"');
      expect(html).not.toContain('og:image');
      expect(html).not.toMatch(/<img\b|<style\b|\sstyle="|\son\w+="/);
      expect(html).not.toMatch(/(?:src|href)="(?:https?:)?\/\/(?!muse-recipes\.com)/);
      expect(html).toContain('rel="icon" href="/favicon.svg"');
    });
  }
  it('has a real favicon', () => {
    expect(existsSync(new URL('../public/favicon.svg', import.meta.url))).toBe(true);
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
    expect(html).toContain('No reviews yet — be the first');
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
  it('uses the same shelf on home and browse with one search, no form or dropdowns', () => {
    const home = renderPage('/', snapshot);
    const browse = renderPage('/browse', snapshot);
    const main = (html: string) => html.split('<main id="main">')[1]?.split('</main>')[0];
    expect(main(home)).toBe(main(browse));
    expect(home.match(/type="search"/g)).toHaveLength(1);
    expect(home).not.toMatch(/<form|<select/);
    expect(home).toContain('Contribute a template');
    expect(home).toContain('/api/auth/login?return_to=%2Fbrowse');
    expect(home).toContain('class="card-link"');
    expect(home).toContain('0 reviews');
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
