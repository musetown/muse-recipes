import type { Catalog } from '../catalog/service';
import { thumbnailKeys } from '../thumbnail/keys';
import type { Products } from './service';

/**
 * Adds each template's tagline, thumbnail and cover for the account pages.
 *
 * A live template gets the public 400px screenshot thumbnails its template page shows.
 * A template with nothing live has no public files, so its owner gets short-lived
 * private links to its newest version's own images instead: the first screenshot as
 * the thumbnail (the cover when it has none), and the cover as `cover_url`.
 */
export async function withThumbnails<
  T extends {
    slug: string;
    share_url: string | null;
    current_version: string;
    versions: { version: unknown }[];
  },
>(
  catalog: Catalog,
  result: { templates: T[] },
  inspect: (slug: string, version: string) => Promise<Awaited<ReturnType<Products['inspect']>>>,
) {
  return {
    templates: await Promise.all(
      result.templates.map(async (t) => {
        const screenshots: { url: string; alt: string }[] = [];
        let tagline: string | null = null;
        let thumbnail: string | null = null;
        let cover: string | null = null;
        if (t.share_url && t.current_version) {
          const version = await catalog.store.version(t.slug, t.current_version);
          tagline = version?.manifest?.tagline ?? null;
          const prefix = version?.assetPrefix ?? `assets/templates/${t.slug}/${t.current_version}`;
          for (const shot of version?.manifest?.assets.screenshots ?? []) {
            const key = shot.sha256 !== null && thumbnailKeys(`${prefix}/${shot.path}`)[0]?.key;
            if (key) screenshots.push({ url: `/${key}`, alt: shot.alt });
          }
          thumbnail = screenshots[0]?.url ?? null;
        } else {
          const newest = t.versions
            .map((v) => String(v.version))
            .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
          try {
            const detail = newest ? await inspect(t.slug, newest) : undefined;
            tagline = detail?.manifest?.tagline ?? null;
            cover = detail?.cover?.url ?? null;
            thumbnail = detail?.screenshots[0]?.url ?? cover;
          } catch {
            // A version whose file cannot be read still lists, with the placeholder.
          }
        }
        return { ...t, tagline, thumbnail_url: thumbnail, cover_url: cover, screenshots };
      }),
    ),
  };
}
