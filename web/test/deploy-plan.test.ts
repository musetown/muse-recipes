import { describe, expect, it } from 'vitest';
import { HASHED_DIR, shellLine, siteDeployCommands } from '../deploy/plan';
import viteConfig from '../vite.config';

const commands = siteDeployCommands({
  distDir: '/repo/web/dist',
  bucket: 'muse-recipes-site-prod',
  distributionId: 'E123EXAMPLE',
});

// The paths CloudFront routes away from the site bucket (infra/lib/edge.ts).
const ROUTED_ELSEWHERE = ['assets', 'api', 'mcp'];

describe('site build', () => {
  it('puts hashed files where CloudFront still serves the site bucket', () => {
    expect(viteConfig.build?.assetsDir).toBe(HASHED_DIR);
    expect(ROUTED_ELSEWHERE).not.toContain(HASHED_DIR);
  });
});

describe('site deploy plan', () => {
  it('is four AWS CLI commands: hashed files, the rest, pages, then the invalidation', () => {
    expect(commands.map((command) => command.slice(0, 3).join(' '))).toEqual([
      'aws s3 sync',
      'aws s3 sync',
      'aws s3 sync',
      'aws cloudfront create-invalidation',
    ]);
  });

  it('uploads hashed files first, cacheable for a year, and never deletes them', () => {
    expect(shellLine(commands[0] ?? [])).toBe(
      'aws s3 sync --region us-west-1 --no-progress /repo/web/dist/static ' +
        "s3://muse-recipes-site-prod/static --cache-control 'public, max-age=31536000, immutable'",
    );
  });

  it('uploads everything else to be revalidated, and removes what the build dropped', () => {
    expect(shellLine(commands[1] ?? [])).toBe(
      'aws s3 sync --region us-west-1 --no-progress /repo/web/dist ' +
        "s3://muse-recipes-site-prod --exclude 'static/*' --exclude '*.html' --cache-control no-cache --delete",
    );
  });

  it('uploads pages as UTF-8 HTML to be revalidated, and removes pages the build dropped', () => {
    expect(shellLine(commands[2] ?? [])).toBe(
      'aws s3 sync --region us-west-1 --no-progress /repo/web/dist ' +
        "s3://muse-recipes-site-prod --exclude '*' --include '*.html' --exclude 'static/*' " +
        "--content-type 'text/html; charset=utf-8' --cache-control no-cache --delete",
    );
  });

  it('invalidates the whole distribution', () => {
    expect(shellLine(commands[3] ?? [])).toBe(
      "aws cloudfront create-invalidation --distribution-id E123EXAMPLE --paths '/*'",
    );
  });
});
