import type { Snapshot } from './catalog';
export function sitemap(snapshot: Snapshot) {
  const paths = [
    '/',
    '/browse',
    '/start',
    '/create',
    '/privacy',
    '/terms',
    ...snapshot.entries
      .filter((e) => e.recipe.listed !== false)
      .map((e) => `/s/${e.recipe.short_id}`),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map((path) => `<url><loc>https://ohhana.ai${path}</loc></url>`).join('')}</urlset>`;
}
