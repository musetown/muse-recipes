import { Duration, RemovalPolicy, aws_s3 as s3 } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { ASSETS_BUCKET_NAME, SITE_BUCKET_NAME } from './config';

/**
 * The two buckets (DESIGN.md §3.7). Both are private, block all public access,
 * are versioned and SSE-S3 encrypted, and refuse plain-HTTP requests. CloudFront
 * is the only reader, through the bucket policies `Edge` adds.
 */
export class Storage extends Construct {
  /** The static frontend build, written by the site deploy. No user content. */
  readonly siteBucket: s3.Bucket;
  /** All user content: published assets under `assets/`, staged uploads under `drafts/`. */
  readonly assetsBucket: s3.Bucket;

  constructor(scope: Construct, id: string) {
    super(scope, id);

    const common = {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: true,
      // Kept when the stack is updated or deleted, but removed if the stack's
      // own creation fails, so a failed first deploy leaves no bucket holding
      // the name and blocking the retry.
      removalPolicy: RemovalPolicy.RETAIN_ON_UPDATE_OR_DELETE,
    } satisfies s3.BucketProps;

    // Versioning guards against an accidental overwrite; 30 days is the window.
    const housekeeping: s3.LifecycleRule = {
      id: 'expire-noncurrent-versions',
      noncurrentVersionExpiration: Duration.days(30),
      abortIncompleteMultipartUploadAfter: Duration.days(7),
    };

    this.siteBucket = new s3.Bucket(this, 'SiteBucket', {
      ...common,
      bucketName: SITE_BUCKET_NAME,
      lifecycleRules: [housekeeping],
    });

    this.assetsBucket = new s3.Bucket(this, 'AssetsBucket', {
      ...common,
      bucketName: ASSETS_BUCKET_NAME,
      cors: [
        {
          allowedOrigins: ['https://muse-recipes.com'],
          allowedMethods: [s3.HttpMethods.POST, s3.HttpMethods.GET, s3.HttpMethods.HEAD],
          allowedHeaders: ['Content-Type'],
          maxAge: 900,
        },
      ],
      lifecycleRules: [
        housekeeping,
        { id: 'expire-account-exports', prefix: 'private/accounts/', expiration: Duration.days(1) },
        // Abandoned uploads: a draft that was never published.
        { id: 'expire-abandoned-drafts', prefix: 'drafts/', expiration: Duration.days(30) },
      ],
    });
  }
}
