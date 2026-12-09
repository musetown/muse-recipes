import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

/** `content` of the first <meta> whose name/property attribute equals `key`. */
function meta(key: string): string | undefined {
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/g)) {
    if (new RegExp(`\\b(?:name|property)="${key}"`).test(tag)) {
      return /\bcontent="([^"]*)"/.exec(tag)?.[1];
    }
  }
  return undefined;
}

// DESIGN.md §4: every public page is static HTML with og: tags.
describe('placeholder home page', () => {
  it('has a title, description and canonical URL', () => {
    expect(html).toContain('<title>Muse Recipes</title>');
    expect(meta('description')).toBeTruthy();
    expect(html).toContain('<link rel="canonical" href="https://muse-recipes.com/" />');
  });

  it('has og: tags that agree with the page', () => {
    expect(meta('og:type')).toBe('website');
    expect(meta('og:title')).toBe('Muse Recipes');
    expect(meta('og:url')).toBe('https://muse-recipes.com/');
    expect(meta('og:description')).toBe(meta('description'));
  });

  it('has a favicon', () => {
    expect(html).toContain('<link rel="icon" href="/favicon.svg" type="image/svg+xml" />');
    expect(existsSync(new URL('../public/favicon.svg', import.meta.url))).toBe(true);
  });

  // Also what the Content-Security-Policy on the distribution allows: same-origin
  // files only, nothing inline.
  it('loads nothing from another origin and has no inline style', () => {
    expect(html).not.toMatch(/(?:src|href)="(?:https?:)?\/\/(?!muse-recipes\.com)/);
    expect(html).not.toMatch(/<style\b|\sstyle="/);
  });

  it('ships no script', () => {
    expect(html).not.toMatch(/<script\b/);
  });
});
