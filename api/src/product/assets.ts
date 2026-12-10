import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectVersionsCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
export interface Assets {
  read(key: string): Promise<Buffer>;
  write(key: string, bytes: Uint8Array, type: string): Promise<void>;
  upload(key: string, bytes: number): Promise<{ url: string; fields: Record<string, string> }>;
  download(key: string): Promise<string>;
  erase(prefix: string): Promise<void>;
}
export class S3Assets implements Assets {
  constructor(
    readonly client: S3Client,
    readonly bucket: string,
  ) {}
  async read(key: string) {
    const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!result.Body || (result.ContentLength ?? 0) > 35 * 1024 * 1024)
      throw new Error('Object unavailable or too large');
    return Buffer.from(await result.Body.transformToByteArray());
  }
  async write(key: string, bytes: Uint8Array, type: string) {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: bytes,
        ContentType: type,
        CacheControl: key.startsWith('assets/') ? 'public, max-age=86400, immutable' : 'no-store',
      }),
    );
  }
  upload(key: string, bytes: number) {
    if (
      !/^drafts\/creator_[a-f0-9]{32}\/[a-f0-9]{32}\.mrec$/.test(key) ||
      !Number.isInteger(bytes) ||
      bytes < 1 ||
      bytes > 25 * 1024 * 1024
    )
      throw new Error('Invalid private upload');
    return createPresignedPost(this.client, {
      Bucket: this.bucket,
      Key: key,
      Expires: 900,
      Fields: { 'Content-Type': 'application/zip' },
      Conditions: [
        ['content-length-range', bytes, bytes],
        ['eq', '$Content-Type', 'application/zip'],
      ],
    });
  }
  download(key: string) {
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
      expiresIn: 900,
    });
  }
  /** Remove every S3 version, not just add a delete marker over personal data. */
  async erase(prefix: string) {
    let keyMarker: string | undefined, versionMarker: string | undefined;
    do {
      const result = await this.client.send(
        new ListObjectVersionsCommand({
          Bucket: this.bucket,
          Prefix: prefix,
          KeyMarker: keyMarker,
          VersionIdMarker: versionMarker,
        }),
      );
      for (const item of [...(result.Versions ?? []), ...(result.DeleteMarkers ?? [])]) {
        if (item.Key && item.VersionId)
          await this.client.send(
            new DeleteObjectCommand({
              Bucket: this.bucket,
              Key: item.Key,
              VersionId: item.VersionId,
            }),
          );
      }
      keyMarker = result.IsTruncated ? result.NextKeyMarker : undefined;
      versionMarker = result.IsTruncated ? result.NextVersionIdMarker : undefined;
    } while (keyMarker);
  }
}
