import { discoveryView } from '../catalog/preview';
import type { Engagement } from './engagement';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { renderPage } from '../../../web/site/render';
import type { Catalog } from '../catalog/service';
const s3 = new S3Client({});
export async function pageAssets() {
  const object = await s3.send(
    new GetObjectCommand({ Bucket: process.env.SITE_BUCKET, Key: 'page-assets.json' }),
  );
  const value = JSON.parse(await object.Body!.transformToString()) as { assets: string };
  return value.assets;
}
/** The site's not-found page, for browsers that ask for a page we do not have. */
export function notFoundPage(assets: string) {
  return renderPage('/404', { source: 'api', entries: [] }, assets);
}

export async function recipePage(catalog: Catalog, path: string, assets: string) {
  const slug = path.replace(/^\/recipe\//, '').replace(/\/$/, '');
  const recipe = await catalog.preview({ slug });
  return renderPage(
    `/recipe/${slug}`,
    {
      source: 'api',
      entries: [{ recipe, ranks: { popular: 0, rating: 0, newest: 0, updated: 0 } }],
    },
    assets,
  );
}

export async function marketplacePage(catalog: Catalog, path: string, assets: string) {
  // Reuse the public service so stale index entries and private versions are
  // filtered exactly as they are for MCP. Bound parallel payload reads.
  const entries: Parameters<typeof renderPage>[1]['entries'] = [];
  let cursor: string | null = null;
  do {
    const page = await catalog.list({ limit: 50, ...(cursor ? { cursor } : {}) });
    for (let i = 0; i < page.templates.length; i += 8) {
      const batch = await Promise.all(
        page.templates.slice(i, i + 8).map(async (row) => {
          try {
            return await catalog.preview({ slug: row.slug });
          } catch (error) {
            if (
              error instanceof Error &&
              'status' in error &&
              [404, 410].includes(Number(error.status))
            )
              return undefined;
            throw error;
          }
        }),
      );
      for (const recipe of batch)
        if (recipe)
          entries.push({
            recipe,
            ranks: {
              popular: entries.length,
              rating: entries.length,
              newest: entries.length,
              updated: entries.length,
            },
          });
    }
    cursor = page.next_cursor;
  } while (cursor);
  return renderPage(path, { source: 'api', entries }, assets);
}

export async function creatorPage(engagement: Engagement, path: string, assets: string) {
  const profile = await engagement.creator(
    path.replace(/^\/(?:creator\/|@)/, '').replace(/\/$/, ''),
  );
  const { templates, ...creator } = profile;
  return renderPage(
    `/creator/${creator.handle}`,
    {
      source: 'api',
      creator,
      entries: templates.map((recipe, i) => ({
        recipe: discoveryView(recipe),
        ranks: { popular: i, rating: i, newest: i, updated: i },
      })),
    },
    assets,
  );
}
