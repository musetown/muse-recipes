import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { resize } from '../api/src/thumbnail/resize';
async function main() {
  const root = process.argv[2] ?? 'templates/apartment-gym-workout/assets';
  for (const item of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!item.isFile() || !/\.(png|webp)$/.test(item.name)) continue;
    const path = join(item.parentPath, item.name),
      bytes = readFileSync(path),
      meta = await sharp(bytes).metadata();
    const variants = await resize(
      bytes,
      path.endsWith('.png') ? 'image/png' : 'image/webp',
      [400, 640, 1080],
    );
    console.info(
      JSON.stringify({
        path,
        original: { bytes: bytes.length, width: meta.width, height: meta.height },
        variants: await Promise.all(
          variants.map(async (v) => {
            const m = await sharp(v.bytes).metadata();
            return { size: v.width, bytes: v.bytes.length, width: m.width, height: m.height };
          }),
        ),
      }),
    );
  }
}
void main();
