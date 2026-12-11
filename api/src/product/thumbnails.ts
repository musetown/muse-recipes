import type { Catalog } from '../catalog/service';
import type { Products } from './service';
/** Small, read-only indexes. Never unpack a bundle while listing account submissions. */
export async function withThumbnails<
  T extends {
    slug: string;
    share_url: string | null;
    current_version: string;
    versions: { version: unknown; status: unknown }[];
  },
>(
  _catalog: Catalog,
  result: { templates: T[] },
  inspect: (slug: string, version: string) => Promise<Awaited<ReturnType<Products['images']>>>,
) {
  return {
    templates: await Promise.all(
      result.templates.map(async (t) => {
        const read = await Promise.all(
          t.versions.map(async (v) => {
            let own: Awaited<ReturnType<Products['images']>>;
            try {
              own = await inspect(t.slug, String(v.version));
            } catch {
              own = {
                tagline: null,
                image_status: 'pending',
                cover: null,
                icon: null,
                screenshots: [],
              };
            }
            const screenshots = own.screenshots.map((s) => ({
              ...s,
              url: s.thumbnail_url ?? s.url,
              width: s.variants.find((v) => v.size === 400)?.width ?? s.width,
              height: s.variants.find((v) => v.size === 400)?.height ?? s.height,
            }));
            return {
              ...v,
              tagline: own.tagline,
              image_status: own.image_status,
              cover_url: own.cover?.card_url ?? null,
              icon_url: own.icon?.url ?? null,
              screenshots,
            };
          }),
        );
        const newest = [...read].sort((a, b) =>
          String(b.version).localeCompare(String(a.version), undefined, { numeric: true }),
        )[0];
        const shown = (t.share_url && read.find((v) => v.version === t.current_version)) || newest;
        return {
          ...t,
          tagline: shown?.tagline ?? null,
          image_status: shown?.image_status ?? 'pending',
          thumbnail_url: shown?.screenshots[0]?.url ?? shown?.cover_url ?? null,
          cover_url: shown?.cover_url ?? null,
          icon_url: shown?.icon_url ?? null,
          screenshots: shown?.screenshots ?? [],
          versions: read,
        };
      }),
    ),
  };
}
