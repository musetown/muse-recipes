/** Native-free contract shared by API, worker and backfill. Paths are relative to an immutable revision. */
export const IMAGE_INDEX = 'images/v1/index.json';
export const IMAGE_WIDTHS = [400, 640, 1080] as const;
export interface ImageVariant {
  path: string;
  width: number;
  height: number;
  bytes: number;
  size: number;
}
export interface IndexedImage {
  source: string;
  kind: 'screenshot' | 'cover' | 'icon';
  alt: string;
  caption: string;
  variants: ImageVariant[];
}
export interface ImageIndex {
  version: 1;
  tagline: string | null;
  images: IndexedImage[];
  rejected: number;
}
export const revisionPrefix = (bundleKey: string) =>
  bundleKey.slice(0, bundleKey.lastIndexOf('/') + 1);
export const safeVariant = (path: string) =>
  /^assets\/(?:screenshots\/thumbs\/[a-z0-9-]+-(?:400|640|1080)|thumbs\/(?:cover-(?:400|640|1080)|icon-256))\.webp$/.test(
    path,
  );
export async function readImageIndex(
  read: (key: string) => Promise<Buffer>,
  prefix: string,
): Promise<ImageIndex | undefined> {
  try {
    const bytes = await read(`${prefix.replace(/\/$/, '')}/${IMAGE_INDEX}`);
    if (bytes.length > 100_000) return undefined;
    const index = JSON.parse(bytes.toString()) as ImageIndex;
    if (
      index.version !== 1 ||
      !Array.isArray(index.images) ||
      index.images.length > 40 ||
      !index.images.every(
        (i) =>
          ['screenshot', 'cover', 'icon'].includes(i.kind) &&
          typeof i.alt === 'string' &&
          Array.isArray(i.variants) &&
          i.variants.every(
            (v) => safeVariant(v.path) && Number.isInteger(v.width) && Number.isInteger(v.height),
          ),
      )
    )
      return undefined;
    return index;
  } catch {
    return undefined;
  }
}
export const variant = (image: IndexedImage, size: number) =>
  image.variants.find((v) => v.size === size) ?? image.variants[0];

export function publicImageFields(prefix: string, index: ImageIndex | undefined) {
  const images = (index?.images ?? []).map((i) => {
    const variants = i.variants.map((v) => ({ ...v, url: `/${prefix}/${v.path}` }));
    const at = (size: number) => variants.find((v) => v.size === size) ?? variants[0];
    const web = at(1080);
    return {
      kind: i.kind,
      alt: i.alt,
      caption: i.caption,
      url: web?.url ?? '',
      width: web?.width ?? null,
      height: web?.height ?? null,
      thumbnail_url: at(400)?.url,
      card_url: at(640)?.url,
      web_url: web?.url,
      variants,
    };
  });
  const screenshots = images.filter((i) => i.kind === 'screenshot');
  return {
    image_status: index ? (index.rejected ? 'partial' : 'ready') : 'pending',
    screenshots,
    thumbnail_url:
      screenshots[0]?.thumbnail_url ??
      images.find((i) => i.kind === 'cover')?.thumbnail_url ??
      null,
    cover_url: images.find((i) => i.kind === 'cover')?.card_url ?? null,
    icon_url: images.find((i) => i.kind === 'icon')?.url ?? null,
  };
}
