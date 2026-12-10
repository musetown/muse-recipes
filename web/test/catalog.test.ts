import { describe, expect, it, vi } from 'vitest';
import { fixture, loadCatalog } from '../site/catalog';

const inputUrl = (input: string | URL | Request) =>
  new URL(input instanceof Request ? input.url : input);

describe('M3 catalog adapter', () => {
  it('renders offline without making a request', async () => {
    const request = vi.fn();
    expect(await loadCatalog(undefined, request)).toEqual(fixture());
    expect(request).not.toHaveBeenCalled();
  });
  it('consumes paginated M3 list and detail response shapes and preserves server rankings', async () => {
    const recipe = fixture().entries[0]!.recipe;
    const request = vi.fn((input: string | URL | Request) => {
      const url = inputUrl(input);
      if (url.pathname.endsWith(`${recipe.slug}/preview`))
        return Promise.resolve(Response.json(recipe));
      return Promise.resolve(
        Response.json({
          templates: url.searchParams.has('cursor') ? [{ slug: recipe.slug }] : [],
          next_cursor: url.searchParams.has('cursor') ? null : 'page2',
        }),
      );
    });
    const result = await loadCatalog('https://catalog.example', request);
    expect(result.source).toBe('api');
    expect(result.entries[0]!.recipe).toEqual(recipe);
    expect(result.entries[0]!.ranks).toEqual({ popular: 0, rating: 0, newest: 0, updated: 0 });
    expect(request).toHaveBeenCalledTimes(9);
  });
  it('never substitutes a preview recipe for an empty live catalog', async () => {
    const result = await loadCatalog('https://catalog.example', () =>
      Promise.resolve(Response.json({ templates: [], next_cursor: null })),
    );
    expect(result.entries).toEqual([]);
    expect(result.source).toBe('api');
  });
  it('fails an explicitly configured build on API errors or pagination loops', async () => {
    await expect(
      loadCatalog('https://catalog.example', () =>
        Promise.resolve(new Response(null, { status: 503 })),
      ),
    ).rejects.toThrow('503');
    await expect(
      loadCatalog('https://catalog.example', () =>
        Promise.resolve(Response.json({ templates: [], next_cursor: 'again' })),
      ),
    ).rejects.toThrow('pagination');
  });
  it('does not resurrect removed recipes', async () => {
    const recipe = fixture().entries[0]!.recipe;
    await expect(
      loadCatalog('https://catalog.example', (input) =>
        Promise.resolve(
          inputUrl(input).search
            ? Response.json({ templates: [{ slug: recipe.slug }], next_cursor: null })
            : new Response(null, { status: 410 }),
        ),
      ),
    ).rejects.toThrow('410');
  });
});
