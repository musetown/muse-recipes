import type { Files } from '@muse-recipes/template-spec/archive';
import type { Manifest } from '@muse-recipes/template-spec/types';
import sharp from 'sharp';
import { IMAGE_INDEX, IMAGE_WIDTHS, type ImageIndex, type IndexedImage } from './image-index';
import { resize } from './resize';
/** Runs only inside the dedicated Linux Sharp worker (or local tests), never in API/MCP. */
export async function generateBundleImages(
  files: Files,
  write: (path: string, bytes: Buffer, type: string) => Promise<void>,
  transform: typeof resize = resize,
) {
  const manifest = JSON.parse(Buffer.from(files['manifest.json']!).toString()) as Manifest;
  const index: ImageIndex = {
    version: 1,
    tagline: manifest.tagline ?? null,
    images: [],
    rejected: 0,
  };
  const inputs = [
    ...manifest.assets.screenshots.map((asset) => ({ asset, kind: 'screenshot' as const })),
    ...(manifest.assets.cover ? [{ asset: manifest.assets.cover, kind: 'cover' as const }] : []),
    ...(manifest.assets.icon ? [{ asset: manifest.assets.icon, kind: 'icon' as const }] : []),
  ];
  for (const { asset, kind } of inputs) {
    if (asset.sha256 === null || !files[asset.path]) continue;
    if (!/^assets\/(?:screenshots\/[a-z0-9-]+|cover|icon)\.(png|webp)$/.test(asset.path)) {
      index.rejected++;
      continue;
    }
    let outputs;
    try {
      outputs = await transform(
        Buffer.from(files[asset.path]!),
        asset.path.endsWith('.png') ? 'image/png' : 'image/webp',
        kind === 'icon' ? [256] : [...IMAGE_WIDTHS],
      );
    } catch {
      index.rejected++;
      continue;
    }
    const image: IndexedImage = {
      source: asset.path,
      kind,
      alt: asset.alt,
      caption: 'caption' in asset ? String(asset.caption) : '',
      variants: [],
    };
    for (const output of outputs) {
      const name = asset.path
        .split('/')
        .pop()!
        .replace(/\.(png|webp)$/, '');
      const path =
        kind === 'screenshot'
          ? `assets/screenshots/thumbs/${name}-${output.width}.webp`
          : `assets/thumbs/${kind}-${output.width}.webp`;
      const meta = await sharp(output.bytes).metadata();
      await write(path, output.bytes, 'image/webp');
      image.variants.push({
        path,
        size: output.width,
        width: meta.width,
        height: meta.height,
        bytes: output.bytes.length,
      });
    }
    index.images.push(image);
  }
  // Commit the small index last. Readers never advertise partially written files.
  await write(IMAGE_INDEX, Buffer.from(JSON.stringify(index)), 'application/json');
  return index;
}
