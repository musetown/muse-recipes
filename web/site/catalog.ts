import { discoveryView } from '../../api/src/catalog/preview';
import { readFileSync } from 'node:fs';
import { briefOf } from './about';
import type { Catalog } from '../../api/src/catalog/service';
import { COMMUNITY_LICENSE, type Manifest } from '@muse-recipes/template-spec/types';

export type Recipe = Awaited<ReturnType<Catalog['preview']>>;
export const sorts = ['popular', 'rating', 'newest', 'updated'] as const;
export type Sort = (typeof sorts)[number];
export interface Entry {
  recipe: Recipe;
  ranks: Record<Sort, number>;
}
export interface Snapshot {
  source: 'preview' | 'api';
  creator?: {
    handle: string;
    display_name: string;
    member_since: string;
    installs: number;
    downloads: number | null;
  };
  entries: Entry[];
}

/** Read canonical bytes directly; never regenerate or trim the public prompt. */
export function fixture(): Snapshot {
  const root = new URL('../../templates/apartment-gym-workout/', import.meta.url);
  const m = JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8')) as Manifest;
  return {
    source: 'preview',
    entries: [
      {
        ranks: { popular: 0, rating: 0, newest: 0, updated: 0 },
        recipe: discoveryView({
          id: m.id,
          slug: m.slug,
          short_id: 'N5_XMpYDRX6vG2ueFgBf7A',
          share_url: 'https://ohhana.ai/s/N5_XMpYDRX6vG2ueFgBf7A',
          title: m.name,
          description: m.description,
          category: m.categories[0]!,
          tags: m.tags ?? [],
          author: { display_name: m.author.display_name },
          recipe_number: 1,
          version: m.version,
          latest_version: m.version,
          updated_at: m.updated_at,
          installs: 0,
          downloads: null,
          rating: { count: 0, average: null },
          status: 'published',
          listed: true,
          master_prompt: readFileSync(new URL('prompt.txt', root), 'utf8'),
          spec: m.spec,
          slots: m.slots,
          brief: briefOf(m),
          icon_url: null,
          thumbnail_url: null,
          cover_url: null,
          image_status: 'pending',
          screenshots: [],
          changelog: m.changelog,
          compatibility: m.compatibility,
          template_format_version: m.template_format_version,
          ambiguities: m.ambiguities ?? [],
          verification: m.verification,
          license: m.license ?? COMMUNITY_LICENSE,
        }),
      },
    ],
  };
}

/** Build-time reads only. Preview is explicit; configured API failures fail the build. */
export async function loadCatalog(
  origin?: string,
  request: typeof fetch = fetch,
): Promise<Snapshot> {
  if (!origin) return fixture();
  const base = new URL(origin);
  if (base.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(base.hostname)) {
    throw new Error('Catalog origin requires HTTPS.');
  }
  const get = async (path: string) => {
    let response = await request(new URL(path, base), { signal: AbortSignal.timeout(10_000) });
    if (path.endsWith('/preview') && response.status === 404) {
      response = await request(new URL(path.slice(0, -8), base), {
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok)
        return discoveryView((await response.json()) as Awaited<ReturnType<Catalog['get']>>);
    }
    if (!response.ok) throw new Error(`Catalog read failed (${response.status}).`);
    return (await response.json()) as unknown;
  };
  const ranked = {} as Record<Sort, string[]>;
  for (const sort of sorts) {
    ranked[sort] = [];
    let cursor: string | null = null;
    const seen = new Set<string>();
    do {
      const query = new URLSearchParams({ sort, limit: '50' });
      if (cursor) query.set('cursor', cursor);
      const page = (await get(`/api/templates?${query}`)) as Awaited<ReturnType<Catalog['list']>>;
      if (!Array.isArray(page.templates)) throw new Error('Invalid catalog response.');
      for (const row of page.templates) {
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(row.slug) || ranked[sort].includes(row.slug)) {
          throw new Error('Invalid or duplicate catalog slug.');
        }
        ranked[sort].push(row.slug);
      }
      cursor = page.next_cursor;
      if (cursor && (seen.has(cursor) || ranked[sort].length >= 2000))
        throw new Error('Catalog pagination exceeded.');
      if (cursor) seen.add(cursor);
    } while (cursor);
  }
  if (
    sorts.some(
      (sort) =>
        ranked[sort].length !== ranked.popular.length ||
        ranked.popular.some((slug) => !ranked[sort].includes(slug)),
    )
  ) {
    throw new Error('Catalog changed during generation; rebuild for a consistent snapshot.');
  }
  const entries: Entry[] = [];
  for (const slug of ranked.popular) {
    const recipe = (await get(`/api/templates/${slug}/preview`)) as Recipe;
    if (recipe.slug !== slug || recipe.status !== 'published' || !Array.isArray(recipe.slots)) {
      throw new Error('Catalog detail is unavailable; rebuild.');
    }
    entries.push({
      recipe,
      ranks: Object.fromEntries(sorts.map((sort) => [sort, ranked[sort].indexOf(slug)])) as Record<
        Sort,
        number
      >,
    });
  }
  return { source: 'api', entries };
}
