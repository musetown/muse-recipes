/**
 * Where production is, and which outputs of the CDK stack name the site bucket
 * and the distribution. `infra/` defines them; its tests check they exist.
 */
export const PRODUCTION = {
  stackName: 'MuseRecipesProd',
  region: 'us-west-1',
  bucketOutput: 'SiteBucketName',
  distributionOutput: 'DistributionId',
} as const;

/**
 * The folder, inside the build, for files whose names carry a content hash.
 * Not `assets`: CloudFront sends /assets/* to the assets bucket (user content).
 */
export const HASHED_DIR = 'static';

/** A hashed file never changes, so browsers and CloudFront may keep it for a year. */
export const CACHE_HASHED = 'public, max-age=31536000, immutable';
/** Everything else (HTML, the favicon) is checked against the origin on every use. */
export const CACHE_REVALIDATE = 'no-cache';
/** Pages say their encoding in the header too; `aws s3 sync` alone sends bare `text/html`. */
export const HTML_CONTENT_TYPE = 'text/html; charset=utf-8';

export interface SiteDeployTarget {
  /** The Vite build output directory. */
  readonly distDir: string;
  readonly bucket: string;
  readonly distributionId: string;
}

/** One AWS CLI invocation, as an argument vector. */
export type Command = readonly string[];

/**
 * The AWS CLI commands that publish a build (DESIGN.md §3.4, §3.7), in order:
 *
 * 1. Hashed files first, so a page never refers to a file that is not there yet.
 *    Old ones are left in place for pages still open in someone's browser.
 * 2. Everything else except pages, removing what the build no longer contains.
 * 3. Pages, with an explicit UTF-8 content type, removing pages the build dropped.
 * 4. Invalidate CloudFront, so the new HTML is served at once.
 */
export function siteDeployCommands(target: SiteDeployTarget): Command[] {
  const { distDir, bucket, distributionId } = target;
  const sync = ['aws', 's3', 'sync', '--region', PRODUCTION.region, '--no-progress'];
  return [
    [
      ...sync,
      `${distDir}/${HASHED_DIR}`,
      `s3://${bucket}/${HASHED_DIR}`,
      '--cache-control',
      CACHE_HASHED,
    ],
    [
      ...sync,
      distDir,
      `s3://${bucket}`,
      '--exclude',
      `${HASHED_DIR}/*`,
      '--exclude',
      '*.html',
      '--cache-control',
      CACHE_REVALIDATE,
      '--delete',
    ],
    [
      ...sync,
      distDir,
      `s3://${bucket}`,
      '--exclude',
      '*',
      '--include',
      '*.html',
      '--exclude',
      `${HASHED_DIR}/*`,
      '--content-type',
      HTML_CONTENT_TYPE,
      '--cache-control',
      CACHE_REVALIDATE,
      '--delete',
    ],
    [
      'aws',
      'cloudfront',
      'create-invalidation',
      '--distribution-id',
      distributionId,
      '--paths',
      '/*',
    ],
  ];
}

/** A command as it would be typed in a shell, for printing. */
export function shellLine(command: Command): string {
  return command.map((arg) => (/^[\w./:=@-]+$/.test(arg) ? arg : `'${arg}'`)).join(' ');
}
