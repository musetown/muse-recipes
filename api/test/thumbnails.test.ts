import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import type { Context, S3Event } from 'aws-lambda';
import {
  createThumbnailHandler,
  resize,
  thumbnailKeys,
  MAX_IMAGE_BYTES,
} from '../src/thumbnail/handler';
import { S3Assets } from '../src/product/assets';
const key = `assets/templates/example/1.0.0/${'a'.repeat(32)}/assets/screenshots/home.png`;
const png = () =>
  sharp({ create: { width: 1200, height: 900, channels: 4, background: '#fff' } })
    .png()
    .toBuffer();
function event(name = key, size = 100): S3Event {
  return {
    Records: [
      {
        eventName: 'ObjectCreated:Put',
        s3: { bucket: { name: 'test-bucket' }, object: { key: encodeURIComponent(name), size } },
      },
    ],
  } as S3Event;
}
const context = { awsRequestId: 'test-request' } as Context;
describe('thumbnail worker', () => {
  it('generates only immutable approved screenshot targets, never drafts or recursive thumbs', () => {
    expect(thumbnailKeys(key).map((x) => x.width)).toEqual([400, 800]);
    for (const path of [
      'drafts/user/screenshot.png',
      'assets/templates/example/1.0.0/assets/screenshots/home.png',
      `${key}/../x.png`,
      thumbnailKeys(key)[0]!.key,
      key.replace('.png', '.svg'),
    ])
      expect(thumbnailKeys(path)).toEqual([]);
  });
  it('makes one public copy of an approved icon, and none for a draft, a cover or its own output', async () => {
    const icon = `assets/templates/example/1.0.0/${'a'.repeat(32)}/assets/icon.png`;
    const target = `assets/templates/example/1.0.0/${'a'.repeat(32)}/assets/thumbs/icon-256.webp`;
    expect(thumbnailKeys(icon)).toEqual([{ width: 256, key: target }]);
    expect(thumbnailKeys(icon.replace('.png', '.webp'))).toEqual([{ width: 256, key: target }]);
    for (const path of [
      'drafts/creator/example/1.0.0/assets/icon.png',
      'assets/templates/example/1.0.0/assets/icon.png',
      icon.replace('icon.png', 'cover.png'),
      icon.replace('icon.png', 'logo.png'),
      icon.replace('icon.png', 'icon.svg'),
      target,
    ])
      expect(thumbnailKeys(path)).toEqual([]);
    const bytes = await sharp({
      create: { width: 512, height: 512, channels: 4, background: '#c33' },
    })
      .png()
      .toBuffer();
    const send = vi.fn().mockImplementation((command) =>
      Promise.resolve(
        command instanceof GetObjectCommand
          ? {
              ContentLength: bytes.length,
              Body: Readable.from([bytes]),
              ContentType: 'image/png',
            }
          : {},
      ),
    );
    const run = createThumbnailHandler({ send } as unknown as S3Client, 'test-bucket', vi.fn());
    await run(event(icon, bytes.length), context);
    const writes = send.mock.calls
      .map(([command]) => command as unknown)
      .filter((command): command is PutObjectCommand => command instanceof PutObjectCommand);
    expect(writes).toHaveLength(1);
    expect(writes[0]!.input).toMatchObject({ Key: target, ContentType: 'image/webp' });
    expect(await sharp(writes[0]!.input.Body as Buffer).metadata()).toMatchObject({
      format: 'webp',
      width: 256,
      height: 256,
    });
    // A draft's icon is never read, let alone copied.
    send.mockClear();
    await run(event('drafts/creator/example/1.0.0/assets/icon.png', bytes.length), context);
    expect(send).not.toHaveBeenCalled();
  });
  it('preserves aspect ratio, generates real WebP at 400/800, strips metadata and does not upscale', async () => {
    for (const image of await resize(await png(), 'image/png')) {
      expect(await sharp(image.bytes).metadata()).toMatchObject({
        format: 'webp',
        width: image.width,
        height: image.width * 0.75,
      });
      expect((await sharp(image.bytes).metadata()).exif).toBeUndefined();
    }
    const small = await sharp({
      create: { width: 200, height: 100, channels: 3, background: 'white' },
    })
      .webp()
      .toBuffer();
    expect((await sharp((await resize(small, 'image/webp'))[0]!.bytes).metadata()).width).toBe(200);
  });
  it(
    'rejects corrupt, mislabeled, oversized and decompression-bomb images',
    { timeout: 15000 },
    async () => {
      await expect(resize(Buffer.from('not image'), 'image/png')).rejects.toThrow();
      await expect(resize(await png(), 'image/webp')).rejects.toThrow();
      await expect(resize(Buffer.alloc(MAX_IMAGE_BYTES + 1), 'image/png')).rejects.toThrow();
      const huge = await sharp({
        create: { width: 7000, height: 6000, channels: 3, background: 'white' },
      })
        .png()
        .toBuffer();
      await expect(resize(huge, 'image/png')).rejects.toThrow();
      const jpeg = await sharp(await png())
        .jpeg()
        .toBuffer();
      await expect(resize(jpeg, 'image/jpeg')).rejects.toThrow();
    },
  );
  it('rechecks S3 byte length, writes only WebP thumbs and safely repeats duplicate events', async () => {
    const bytes = await png();
    const send = vi.fn((command: unknown) =>
      Promise.resolve(
        command instanceof GetObjectCommand
          ? { Body: Readable.from([bytes]), ContentLength: bytes.length, ContentType: 'image/png' }
          : {},
      ),
    );
    const run = createThumbnailHandler({ send } as unknown as S3Client, 'test-bucket', vi.fn());
    await run(event(key, bytes.length), context);
    await run(event(key, bytes.length), context);
    const writes = send.mock.calls
      .map(([command]) => command)
      .filter((command) => command instanceof PutObjectCommand);
    expect(writes).toHaveLength(4);
    expect(writes[0]!.input).toMatchObject({
      Key: thumbnailKeys(key)[0]!.key,
      ContentType: 'image/webp',
      CacheControl: 'public, max-age=86400, immutable',
    });
  });
  it('ignores private/recursive/wrong-bucket events; rejects size failures without writes', async () => {
    const send = vi
      .fn()
      .mockResolvedValue({ ContentLength: MAX_IMAGE_BYTES + 1, Body: Readable.from([]) });
    const run = createThumbnailHandler({ send } as unknown as S3Client, 'test-bucket', vi.fn());
    await run(event('drafts/anything.png'), context);
    await run(event(thumbnailKeys(key)[0]!.key), context);
    const wrong = event();
    wrong.Records[0]!.s3.bucket.name = 'other';
    await run(wrong, context);
    await run(event(key, MAX_IMAGE_BYTES + 1), context);
    expect(send).not.toHaveBeenCalled();
    await run(event(), context);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('rejects streams exceeding declared length and retries transient storage errors', async () => {
    const bytes = await png();
    const send = vi.fn().mockResolvedValue({
      ContentLength: 1,
      Body: Readable.from([bytes]),
      ContentType: 'image/png',
    });
    const run = createThumbnailHandler({ send } as unknown as S3Client, 'test-bucket', vi.fn());
    await run(event(), context);
    expect(send).toHaveBeenCalledTimes(1);
    send.mockRejectedValueOnce(Object.assign(new Error('gone'), { name: 'NoSuchKey' }));
    await run(event(), context);
    send.mockRejectedValueOnce(new Error('transient'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(run(event(), context)).rejects.toThrow('Thumbnail storage failed');
    error.mockRestore();
  });
});
describe('presigned bundle upload', () => {
  const assets = new S3Assets(
    new S3Client({
      region: 'us-west-1',
      credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    }),
    'test-bucket',
  );
  const draft = `drafts/creator_${'a'.repeat(32)}/${'b'.repeat(32)}.oh`;
  it('accepts only the .oh extension for a draft upload', () => {
    expect(() => assets.upload(draft.replace(/\.oh$/, '.mrec'), 1024)).toThrow(
      'Invalid private upload',
    );
    expect(() => assets.upload(draft.replace(/\.oh$/, '.zip'), 1024)).toThrow(
      'Invalid private upload',
    );
  });
  it('signs the exact private key, zip MIME and declared size for only 15 minutes', async () => {
    const start = Date.now();
    const result = await assets.upload(draft, 1024);
    const policy = JSON.parse(Buffer.from(result.fields.Policy!, 'base64').toString()) as {
      expiration: string;
      conditions: unknown[];
    };
    expect(result.fields.key).toBe(draft);
    expect(result.fields['Content-Type']).toBe('application/zip');
    expect(policy.conditions).toContainEqual(['content-length-range', 1024, 1024]);
    expect(policy.conditions).toContainEqual(['eq', '$Content-Type', 'application/zip']);
    expect(Date.parse(policy.expiration) - start).toBeLessThanOrEqual(900000);
  });
  it('refuses public or arbitrary keys and non-integer/oversized uploads', () => {
    for (const size of [0, -1, 1.5, 25 * 1024 * 1024 + 1])
      expect(() => assets.upload(draft, size)).toThrow();
    expect(() => assets.upload(key, 100)).toThrow();
  });
});
