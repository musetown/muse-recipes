import sharp from 'sharp';
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_PIXELS = 40_000_000;
export class InvalidImage extends Error {}
export async function resize(bytes: Buffer, contentType: string, widths: number[] = [400, 800]) {
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw new InvalidImage('size');
  try {
    const input = sharp(bytes, {
      limitInputPixels: MAX_PIXELS,
      failOn: 'warning',
      animated: false,
    });
    const meta = await input.metadata();
    if (
      !['png', 'webp'].includes(meta.format ?? '') ||
      contentType !== `image/${meta.format}` ||
      (meta.pages ?? 1) !== 1
    )
      throw new InvalidImage('format');
    const result: { width: number; bytes: Buffer }[] = [];
    // Decode sequentially: three simultaneous 40MP rasters can exhaust a 512MB worker.
    for (const width of widths)
      result.push({
        width,
        bytes: await (async () => {
          const maxBytes = width <= 400 ? 100_000 : width <= 640 ? 200_000 : 350_000;
          for (const quality of [82, 65, 45, 25]) {
            const bytes = await input
              .clone()
              .rotate()
              .resize({ width, height: width, fit: 'inside', withoutEnlargement: true })
              .webp({ quality })
              .toBuffer();
            if (bytes.length <= maxBytes) return bytes;
          }
          throw new InvalidImage('output_size');
        })(),
      });
    return result;
  } catch {
    throw new InvalidImage('decode');
  }
}
