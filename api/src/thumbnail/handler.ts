import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { Context, S3Event } from 'aws-lambda';
import sharp from 'sharp';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_PIXELS = 40_000_000;
import { thumbnailKeys } from './keys';
export { thumbnailKeys } from './keys';
class InvalidImage extends Error {}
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
    return await Promise.all(
      widths.map(async (width) => ({
        width,
        bytes: await input
          .clone()
          .rotate()
          .resize({ width, withoutEnlargement: true })
          .webp({ quality: 82 })
          .toBuffer(),
      })),
    );
  } catch {
    throw new InvalidImage('decode');
  }
}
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
