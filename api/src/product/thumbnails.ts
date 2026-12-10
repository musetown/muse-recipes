import { iconUrl, type Catalog } from '../catalog/service';
import { thumbnailKeys } from '../thumbnail/keys';
import type { Products } from './service';

interface Shot {
  url: string;
  alt: string;
}
interface Images {
  tagline: string | null;
  cover_url: string | null;
  icon_url: string | null;
  screenshots: Shot[];
}
const none = (): Images => ({ tagline: null, cover_url: null, icon_url: null, screenshots: [] });

/**
 * Adds each version's own images, and the template's tagline, thumbnail and cover,
 * for the account pages and the `my_templates` tool.
 *
 * A published version of a live template gets the public 400px screenshot thumbnails
 * its template page shows and the public copy of its icon; covers have no public copy. Every other version (a draft,
 * one in review, anything on a template that is not live) has no public files, so its
 * owner gets short-lived private links to its own screenshots, cover and icon instead.
 *
 * The template's own `thumbnail_url`, `cover_url` and `screenshots` are those of the
 * version that describes it: the live one, else the newest.
 */
export async function withThumbnails<
  T extends {
    slug: string;
    share_url: string | null;
    current_version: string;
    versions: { version: unknown; status: unknown }[];
  },
>(
  catalog: Catalog,
  result: { templates: T[] },
  inspect: (slug: string, version: string) => Promise<Awaited<ReturnType<Products['inspect']>>>,
) {
  const images = async (t: T, version: string, published: boolean): Promise<Images> => {
    try {
      if (t.share_url && published) {
        const row = await catalog.store.version(t.slug, version);
        const prefix = row?.assetPrefix ?? `assets/templates/${t.slug}/${version}`;
        const screenshots: Shot[] = [];
        for (const shot of row?.manifest?.assets.screenshots ?? []) {
          const key = shot.sha256 !== null && thumbnailKeys(`${prefix}/${shot.path}`)[0]?.key;
          if (key) screenshots.push({ url: `/${key}`, alt: shot.alt });
        }
        if (row?.manifest)
          return {
            tagline: row.manifest.tagline ?? null,
            cover_url: null,
            icon_url: iconUrl(prefix, row.manifest.assets.icon),
            screenshots,
          };
      }
      const detail = await inspect(t.slug, version);
      return {
        tagline: detail.manifest?.tagline ?? null,
        cover_url: detail.cover?.url ?? null,
        icon_url: detail.icon?.url ?? null,
        screenshots: detail.screenshots.map(({ url, alt }) => ({ url, alt })),
      };
    } catch {
      // A version whose file cannot be read still lists, with the placeholder.
      return none();
    }
  };
  return {
    templates: await Promise.all(
      result.templates.map(async (t) => {
        const read = await Promise.all(
          t.versions.map(async (v) => ({
            v,
            own: await images(t, String(v.version), v.status === 'published'),
          })),
        );
        const newest = [...read].sort((a, b) =>
          String(b.v.version).localeCompare(String(a.v.version), undefined, { numeric: true }),
        )[0];
        const shown = (
          (t.share_url && read.find(({ v }) => v.version === t.current_version)) ||
          newest
        )?.own;
        return {
          ...t,
          tagline: shown?.tagline ?? null,
          thumbnail_url: shown?.screenshots[0]?.url ?? shown?.cover_url ?? null,
          cover_url: shown?.cover_url ?? null,
          icon_url: shown?.icon_url ?? null,
          screenshots: shown?.screenshots ?? [],
          versions: read.map(({ v, own }) => ({
            ...v,
            cover_url: own.cover_url,
            icon_url: own.icon_url,
            screenshots: own.screenshots,
          })),
        };
      }),
    ),
  };
}
