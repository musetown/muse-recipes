import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { Context, S3Event } from 'aws-lambda';

import { resize, InvalidImage, MAX_IMAGE_BYTES } from './resize';
export { resize, MAX_IMAGE_BYTES, MAX_PIXELS } from './resize';
import { thumbnailKeys } from './keys';
export { thumbnailKeys } from './keys';
import { unpack } from '@muse-recipes/template-spec/transport';
import { generateBundleImages } from './bundle-images';
import { IMAGE_INDEX, readImageIndex } from './image-index';
export function createThumbnailHandler(
  client: S3Client,
  bucket: string,
  log = (entry: Record<string, unknown>) => console.info(entry),
) {
  return async (event: S3Event, context: Context) => {
    for (const record of event.Records) {
      if (record.s3.bucket.name !== bucket || !record.eventName.startsWith('ObjectCreated:'))
        continue;
      let key: string;
      try {
        key = decodeURIComponent(record.s3.object.key.replace(/\+/g, ' '));
      } catch {
        continue;
      }
      const bundle =
        /^(?:private|assets)\/templates\/[a-z0-9-]+\/\d+\.\d+\.\d+\/[a-f0-9]{32}\/bundle\.(?:oh|mrec)$/.test(
          key,
        );
      if (bundle) {
        const prefix = key.slice(0, key.lastIndexOf('/') + 1);
        const read = async (path: string) => {
          const obj = await client.send(new GetObjectCommand({ Bucket: bucket, Key: path }));
          if (!obj.Body || (obj.ContentLength ?? Infinity) > 35 * 1024 * 1024)
            throw new Error('Image source unavailable');
          return Buffer.from(await obj.Body.transformToByteArray());
        };
        if (await readImageIndex(read, prefix)) continue; // Idempotent S3 retries and backfill.
        let files;
        try {
          files = unpack(await read(key));
        } catch {
          log({ level: 'WARN', requestId: context.awsRequestId, result: 'bundle_rejected' });
          continue;
        }
        await generateBundleImages(files, async (path, bytes, type) => {
          await client.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: `${prefix}${path}`,
              Body: bytes,
              ContentType: type,
              CacheControl: key.startsWith('assets/')
                ? 'public, max-age=86400, immutable'
                : 'private, max-age=300',
            }),
          );
        });
        log({
          level: 'INFO',
          requestId: context.awsRequestId,
          result: 'bundle_images_generated',
          index: IMAGE_INDEX,
        });
        continue;
      }
      const targets = thumbnailKeys(key);
      if (!targets.length) continue;
      try {
        if (record.s3.object.size < 1 || record.s3.object.size > MAX_IMAGE_BYTES)
          throw new InvalidImage('size');
        // Read the current immutable object, not an event's historical version:
        // late events must never resurrect content erased by account deletion.
        const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        if (!object.Body || !object.ContentLength || object.ContentLength > MAX_IMAGE_BYTES)
          throw new InvalidImage('size');
        const chunks: Uint8Array[] = [];
        let size = 0;
        for await (const chunk of object.Body as AsyncIterable<Uint8Array>) {
          size += chunk.length;
          if (size > MAX_IMAGE_BYTES) throw new InvalidImage('size');
          chunks.push(chunk);
        }
        if (size !== object.ContentLength) throw new InvalidImage('length');
        const images = await resize(
          Buffer.concat(chunks),
          object.ContentType ?? '',
          targets.map((target) => target.width),
        );
        for (const target of targets) {
          await client.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: target.key,
              Body: images.find((image) => image.width === target.width)!.bytes,
              ContentType: 'image/webp',
              CacheControl: 'public, max-age=86400, immutable',
            }),
          );
        }
        log({ level: 'INFO', requestId: context.awsRequestId, result: 'generated' });
      } catch (error) {
        if (
          error instanceof InvalidImage ||
          (error instanceof Error && error.name === 'NoSuchKey')
        ) {
          log({ level: 'WARN', requestId: context.awsRequestId, result: 'rejected' });
          continue; // Poison input cannot consume retries indefinitely; no bytes/paths in logs.
        }
        console.error({
          level: 'ERROR',
          requestId: context.awsRequestId,
          result: 'thumbnail_failed',
        });
        // eslint-disable-next-line preserve-caught-error -- Do not log SDK causes containing object paths.
        throw new Error('Thumbnail storage failed'); // Retry transient S3 failures.
      }
    }
  };
}
export const handler = createThumbnailHandler(new S3Client({}), process.env.ASSETS_BUCKET ?? '');
