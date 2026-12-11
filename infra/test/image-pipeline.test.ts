import { buildSync } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { resourcesOf, synthesize } from './app';
const { main } = synthesize();
describe('bundle image worker boundaries', () => {
  it('subscribes to immutable private/approved bundles and cannot expose private images through CloudFront', () => {
    const bucket = Object.values(resourcesOf(main, 'AWS::S3::Bucket')).find(
      (r) => r.Properties.BucketName === 'muse-recipes-assets-prod',
    )!;
    const config = JSON.stringify(bucket.Properties.NotificationConfiguration);
    expect(config).toContain('private/templates/');
    expect(config).toContain('assets/templates/');
    expect(config).toContain('.oh');
    expect(config).toContain('.mrec');
    const policies = Object.values(resourcesOf(main, 'AWS::S3::BucketPolicy')).filter((r) =>
      JSON.stringify(r).includes('CloudFrontReadPublishedAssets'),
    );
    expect(policies).toHaveLength(1);
    const text = JSON.stringify(policies);
    expect(text).not.toContain('private/templates/');
    expect(text).not.toContain('/bundle.oh');
    expect(text).not.toContain('index.json');
    expect(text).not.toContain('/assets/cover.png');
    expect(text).toContain('*-1080.webp');
    expect(text).toContain('cover-*.webp');
  });
  it('keeps Sharp confined to the ARM64 thumbnail worker', () => {
    const worker = Object.values(resourcesOf(main, 'AWS::Lambda::Function')).find(
      (r) => r.Properties.FunctionName === 'muse-recipes-prod-thumbnails',
    )!;
    expect(worker.Properties).toMatchObject({
      Architectures: ['arm64'],
      MemorySize: 512,
      Timeout: 120,
    });
  });
  it('cold-starts the real bundled worker without template schema paths or API native packaging', () => {
    const root = resolve(import.meta.dirname, '../..');
    const output = buildSync({
      entryPoints: [resolve(root, 'api/src/thumbnail/handler.ts')],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      external: ['sharp', '@aws-sdk/*'],
      write: false,
      logLevel: 'silent',
    });
    const result = spawnSync(process.execPath, ['-e', output.outputFiles[0]!.text], {
      cwd: root,
      encoding: 'utf8',
      timeout: 5000,
    });
    expect(result.stderr).not.toContain('ERR_INVALID_URL');
    expect(result.status, result.stderr).toBe(0);
  });
});
