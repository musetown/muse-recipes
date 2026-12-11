import { describe, expect, it } from 'vitest';
import { only, resourcesOf, synthesize, type Resource } from './app';

const { main } = synthesize();

const buckets = Object.values(resourcesOf(main, 'AWS::S3::Bucket'));
const bucket = (name: string): Resource => {
  const found = buckets.find((b) => b.Properties.BucketName === name);
  if (!found) throw new Error(`No bucket named ${name}`);
  return found;
};

interface Statement {
  Sid?: string;
  Effect: string;
  Action: string | string[];
  Principal: unknown;
  Resource: unknown;
  Condition?: unknown;
}

/** The statements of the bucket policy attached to the bucket with logical ID `bucketId`. */
function policyStatements(bucketId: string): Statement[] {
  const policy = Object.values(resourcesOf(main, 'AWS::S3::BucketPolicy')).find(
    (p) => (p.Properties.Bucket as { Ref: string }).Ref === bucketId,
  );
  return (policy?.Properties.PolicyDocument as { Statement: Statement[] }).Statement;
}

const logicalId = (name: string) =>
  Object.entries(resourcesOf(main, 'AWS::S3::Bucket')).find(
    ([, b]) => b.Properties.BucketName === name,
  )?.[0] ?? '';

describe('Storage', () => {
  it('creates the two buckets DESIGN.md §3.7 names', () => {
    expect(buckets.map((b) => b.Properties.BucketName).sort()).toEqual([
      'muse-recipes-assets-prod',
      'muse-recipes-site-prod',
    ]);
  });

  it('keeps both private, versioned, encrypted and without ACLs', () => {
    main.allResourcesProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
      VersioningConfiguration: { Status: 'Enabled' },
      BucketEncryption: {
        ServerSideEncryptionConfiguration: [
          { ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } },
        ],
      },
      OwnershipControls: { Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }] },
    });
  });

  it('keeps both when the stack is deleted, but not when its first creation fails', () => {
    for (const b of buckets) {
      expect(b.DeletionPolicy).toBe('RetainExceptOnCreate');
      expect(b.UpdateReplacePolicy).toBe('Retain');
    }
  });

  it('expires old versions after 30 days in both, and abandoned drafts in the assets bucket', () => {
    const housekeeping = {
      Id: 'expire-noncurrent-versions',
      Status: 'Enabled',
      NoncurrentVersionExpiration: { NoncurrentDays: 30 },
      AbortIncompleteMultipartUpload: { DaysAfterInitiation: 7 },
    };
    expect(bucket('muse-recipes-site-prod').Properties.LifecycleConfiguration).toEqual({
      Rules: [housekeeping],
    });
    expect(bucket('muse-recipes-assets-prod').Properties.LifecycleConfiguration).toEqual({
      Rules: [
        housekeeping,
        {
          Id: 'expire-account-exports',
          Status: 'Enabled',
          Prefix: 'private/accounts/',
          ExpirationInDays: 1,
        },
        {
          Id: 'expire-abandoned-drafts',
          Status: 'Enabled',
          Prefix: 'drafts/',
          ExpirationInDays: 30,
        },
      ],
    });
  });

  describe('bucket policies', () => {
    const distributionId = (alias: string) =>
      Object.entries(resourcesOf(main, 'AWS::CloudFront::Distribution')).find(([, d]) =>
        (d.Properties.DistributionConfig as { Aliases: string[] }).Aliases.includes(alias),
      )![0];
    const onlyDistribution = (alias: string) => ({
      StringEquals: {
        'AWS:SourceArn': {
          'Fn::Join': [
            '',
            [
              'arn:aws:cloudfront::',
              { Ref: 'AWS::AccountId' },
              ':distribution/',
              { Ref: distributionId(alias) },
            ],
          ],
        },
      },
    });
    const onlyOurDistribution = onlyDistribution('ohhana.ai');
    const onlyAdminDistribution = onlyDistribution('admin.ohhana.ai');
    const site = policyStatements(logicalId('muse-recipes-site-prod'));
    const assets = policyStatements(logicalId('muse-recipes-assets-prod'));
    const allows = (statements: Statement[]) => statements.filter((s) => s.Effect === 'Allow');

    it('refuse plain HTTP on both buckets', () => {
      for (const statements of [site, assets]) {
        expect(statements).toContainEqual(
          expect.objectContaining({
            Effect: 'Deny',
            Action: 's3:*',
            Condition: { Bool: { 'aws:SecureTransport': 'false' } },
          }),
        );
      }
    });

    it('allow no one but CloudFront, and only our two distributions', () => {
      const all = [...allows(site), ...allows(assets)];
      expect(all).toHaveLength(4);
      for (const statement of all) {
        expect(statement.Principal).toEqual({ Service: 'cloudfront.amazonaws.com' });
        expect(statement.Condition).toEqual(
          statement.Sid === 'AdminCloudFrontReadSite' ? onlyAdminDistribution : onlyOurDistribution,
        );
      }
    });

    it('let CloudFront read and list the site bucket, and the admin console read it', () => {
      expect(allows(site).map((s) => [s.Sid, s.Action])).toEqual([
        ['CloudFrontReadSite', 's3:GetObject'],
        ['CloudFrontListSite', 's3:ListBucket'],
        ['AdminCloudFrontReadSite', 's3:GetObject'],
      ]);
    });

    it('let CloudFront read published assets only: nothing under drafts/, and no listing', () => {
      const bucketArn = { 'Fn::GetAtt': [logicalId('muse-recipes-assets-prod'), 'Arn'] };
      expect(allows(assets)).toEqual([
        expect.objectContaining({
          Action: 's3:GetObject',
          // Only resized approved assets; private variants and originals stay inaccessible.
          Resource: [
            '/assets/templates/*/assets/screenshots/thumbs/*-1080.webp',
            '/assets/templates/*/assets/screenshots/thumbs/*-400.webp',
            '/assets/templates/*/assets/screenshots/thumbs/*-640.webp',
            '/assets/templates/*/assets/thumbs/cover-*.webp',
            '/assets/templates/*/assets/thumbs/icon-256.webp',
          ].map((path) => ({ 'Fn::Join': ['', [bucketArn, path]] })),
        }),
      ]);
    });
  });

  it('is read through one origin access control that signs every request', () => {
    expect(only(main, 'AWS::CloudFront::OriginAccessControl').Properties).toEqual({
      OriginAccessControlConfig: {
        Name: 'muse-recipes-prod-buckets',
        OriginAccessControlOriginType: 's3',
        SigningBehavior: 'no-override',
        SigningProtocol: 'sigv4',
      },
    });
  });
});
