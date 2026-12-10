import { describe, expect, it } from 'vitest';
import { fixture } from '../site/catalog';
import { sitemap } from '../site/sitemap';
import { routes } from '../site/render';
describe('canonical sitemap', () => {
  it('includes only listed short URLs and never the old recipe scheme', () => {
    const data = fixture();
    const unlisted = structuredClone(data.entries[0]!);
    unlisted.recipe.short_id = 'AAAAAAAAAAAAAAAAAAAAAA';
    unlisted.recipe.listed = false;
    data.entries.push(unlisted);
    const xml = sitemap(data);
    expect(xml).toContain(`https://ohhana.ai/s/${data.entries[0]!.recipe.short_id}`);
    expect(xml).not.toContain(unlisted.recipe.short_id);
    expect(xml).not.toContain('/recipe/');
    expect(routes(data)).not.toContain(`/s/${unlisted.recipe.short_id}`);
  });
});
