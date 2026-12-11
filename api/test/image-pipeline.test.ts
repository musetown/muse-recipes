import { afterAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { GetObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import type { Context, S3Event } from 'aws-lambda';
import { generateBundleImages } from '../src/thumbnail/bundle-images';
import { createThumbnailHandler, resize } from '../src/thumbnail/handler';
import { IMAGE_INDEX, readImageIndex, revisionPrefix } from '../src/thumbnail/image-index';
import { unpack } from '@muse-recipes/template-spec/archive';
import { Delivery } from '../src/product/delivery';
import { bundle, world, checks, issuer } from './support/products';
import { cleanup } from '../../template-spec/cli/test/fixture';
afterAll(cleanup);
describe('resized revision images', () => {
  it('caps portrait dimensions, encoded bytes and strips EXIF while retaining originals', async () => {
    const original = await sharp({
      create: { width: 1200, height: 2400, channels: 3, background: '#bcd' },
    })
      .withExif({ IFD0: { Artist: 'private' } })
      .png()
      .toBuffer();
    for (const image of await resize(original, 'image/png', [400, 640, 1080])) {
      const meta = await sharp(image.bytes).metadata();
      expect(meta.width).toBeLessThanOrEqual(image.width);
      expect(meta.height).toBeLessThanOrEqual(image.width);
      expect(meta.height / meta.width).toBe(2);
      expect(meta.exif).toBeUndefined();
      expect(image.bytes.length).toBeLessThanOrEqual(
        image.width === 400 ? 100000 : image.width === 640 ? 200000 : 350000,
      );
    }
    const files = unpack(bundle()),
      before = Buffer.from(files['assets/screenshots/overview.png'] ?? files['manifest.json']!);
    const writes = new Map<string, Buffer>();
    const result = await generateBundleImages(files, (path, bytes) => {
      writes.set(path, bytes);
      return Promise.resolve();
    });
    expect(result.images.filter((i) => i.kind === 'screenshot')).toHaveLength(6);
    expect(result.images[0]!.variants.map((v) => v.size)).toEqual([400, 640, 1080]);
    expect([...writes.keys()].pop()).toBe(IMAGE_INDEX);
    expect(
      Buffer.from(files['assets/screenshots/overview.png'] ?? files['manifest.json']!),
    ).toEqual(before);
  });
  it('keeps other valid images when a screenshot cannot decode and never advertises unwritten variants', async () => {
    const files = unpack(bundle()),
      manifest = JSON.parse(Buffer.from(files['manifest.json']!).toString()) as {
        assets: { screenshots: { path: string }[] };
      };
    files[manifest.assets.screenshots[0]!.path] = Buffer.from('not an image');
    const result = await generateBundleImages(files, () => Promise.resolve());
    expect(result.rejected).toBe(1);
    expect(result.images.filter((i) => i.kind === 'screenshot')).toHaveLength(5);
    const written: string[] = [];
    await expect(
      generateBundleImages(unpack(bundle()), (path) => {
        written.push(path);
        return Promise.reject(new Error('storage'));
      }),
    ).rejects.toThrow('storage');
    expect(written).not.toContain(IMAGE_INDEX);
  });
  it('creates private variants on the upload event exactly once, and never writes public keys', async () => {
    const key = `private/templates/example/1.1.0/${'a'.repeat(32)}/bundle.oh`,
      bytes = bundle();
    const objects = new Map<string, Buffer>([[key, bytes]]);
    const send = vi.fn((command: unknown) => {
      if (command instanceof GetObjectCommand) {
        const data = objects.get(command.input.Key!);
        return data
          ? Promise.resolve({
              ContentLength: data.length,
              Body: { transformToByteArray: () => Promise.resolve(data) },
            })
          : Promise.reject(Object.assign(new Error('missing'), { name: 'NoSuchKey' }));
      }
      if (command instanceof PutObjectCommand) {
        objects.set(command.input.Key!, command.input.Body as Buffer);
        return Promise.resolve({});
      }
      return Promise.reject(new Error('unexpected command'));
    });
    const run = createThumbnailHandler({ send } as unknown as S3Client, 'bucket', vi.fn());
    const event = {
      Records: [
        {
          eventName: 'ObjectCreated:Put',
          s3: { bucket: { name: 'bucket' }, object: { key, size: bytes.length } },
        },
      ],
    } as S3Event;
    await run(event, { awsRequestId: 'test' } as Context);
    const writes = send.mock.calls
      .map(([c]) => c)
      .filter((c): c is PutObjectCommand => c instanceof PutObjectCommand);
    expect(writes.length).toBeGreaterThan(18);
    expect(writes.every((c) => c.input.Key!.startsWith(revisionPrefix(key)))).toBe(true);
    expect(writes.every((c) => c.input.CacheControl === 'private, max-age=300')).toBe(true);
    send.mockClear();
    await run(event, { awsRequestId: 'retry' } as Context);
    expect(send.mock.calls.filter(([c]) => c instanceof PutObjectCommand)).toHaveLength(0);
  });
  it('lists only the small index; private images remain session-bound and public URLs appear after approval', async () => {
    const w = await world();
    await w.products.upload(w.principal('creator'), { bundle_base64: bundle().toString('base64') });
    const read = vi.spyOn(w.assets, 'read'),
      write = vi.spyOn(w.assets, 'write');
    const delivery = new Delivery(
      w.catalog,
      w.products,
      () => Promise.resolve('test-key-with-thirty-two-characters'),
      issuer,
    );
    const images = await delivery.images(w.principal('creator'), 'pocket-budget', '1.1.0');
    expect(images.image_status).toBe('ready');
    expect(images.screenshots[0]!.variants.map((v) => v.size)).toEqual([400, 640, 1080]);
    expect(read.mock.calls.every(([key]) => key.endsWith(IMAGE_INDEX))).toBe(true);
    expect(write).not.toHaveBeenCalled();
    const ticket = new URL(images.screenshots[0]!.thumbnail_url!).pathname.slice(
      '/delivery/'.length,
    );
    await expect(delivery.read(w.principal('other'), ticket, '192.0.2.10')).rejects.toMatchObject({
      status: 403,
    });
    const image = await delivery.read(w.principal('creator'), ticket, '192.0.2.10');
    expect(image.headers).toMatchObject({
      'content-type': 'image/webp',
      'cache-control': 'private, max-age=60',
    });
    expect(read.mock.calls.some(([key]) => key.endsWith('.oh'))).toBe(false);
    expect((await w.catalog.list({})).templates).toHaveLength(0);
    await w.products.submit(w.principal('creator'), {
      template_id: 'pocket-budget',
      version: '1.1.0',
    });
    await expect(
      w.products.images(w.principal('other'), 'pocket-budget', '1.1.0'),
    ).rejects.toMatchObject({ status: 404 });
    expect(
      (await w.products.images(w.principal('reviewer'), 'pocket-budget', '1.1.0', true)).screenshots
        .length,
    ).toBe(6);
    await w.products.review(w.principal('reviewer'), {
      template_id: 'pocket-budget',
      version: '1.1.0',
      decision: 'approve',
      checklist: checks,
    });
    const catalog = await w.catalog.get({ slug: 'pocket-budget' });
    expect(catalog.screenshots[0]!.url).toMatch(/-1080.webp$/);
    expect((await w.catalog.preview({ slug: 'pocket-budget' })).cover_url).toMatch(
      /cover-640.webp$/,
    );
    read.mockClear();
    expect((await w.catalog.list({})).templates[0]!.thumbnail_url).toMatch(/-400.webp$/);
    expect(read.mock.calls.every(([key]) => key.endsWith(IMAGE_INDEX))).toBe(true);
    expect(
      (await w.products.images(w.principal('creator'), 'pocket-budget', '1.1.0')).icon,
    ).toBeNull();
  });
  it('returns a usable placeholder for missing/corrupt indexes, without decoding archives on reads', async () => {
    const w = await world();
    await w.products.upload(w.principal('creator'), { bundle_base64: bundle().toString('base64') });
    for (const key of w.objects.keys())
      if (key.endsWith(IMAGE_INDEX)) w.objects.set(key, Buffer.from('{bad'));
    const read = vi.spyOn(w.assets, 'read');
    expect(await w.products.images(w.principal('creator'), 'pocket-budget', '1.1.0')).toMatchObject(
      { image_status: 'pending', screenshots: [], cover: null },
    );
    expect(read.mock.calls.every(([key]) => key.endsWith(IMAGE_INDEX))).toBe(true);
    expect(
      await readImageIndex(() => Promise.resolve(Buffer.from('{}')), 'private'),
    ).toBeUndefined();
  });
  it('keeps native imports out of the API/MCP image index and routing modules', () => {
    for (const path of [
      'src/product/service.ts',
      'src/product/delivery.ts',
      'src/product/thumbnails.ts',
      'src/thumbnail/image-index.ts',
    ])
      expect(readFileSync(join(import.meta.dirname, '..', path), 'utf8')).not.toMatch(
        /(?:from|import\() ['"]sharp/,
      );
  });
});
