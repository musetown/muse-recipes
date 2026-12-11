import { Stack, aws_iam as iam, aws_lambda as lambda, aws_s3 as s3 } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { ASSETS_BUCKET_NAME } from './config';
import { nodeFunction } from './backend';

export class Thumbnails extends Construct {
  readonly function: lambda.Function;
  constructor(scope: Construct, id: string, bucket: s3.Bucket) {
    super(scope, id);
    // Literal bucket ARN avoids the bucket -> function -> bucket dependency cycle.
    const arn = `arn:${Stack.of(this).partition}:s3:::${ASSETS_BUCKET_NAME}`;
    this.function = nodeFunction(this, 'Worker', {
      functionName: 'muse-recipes-prod-thumbnails',
      description: 'Private and approved image variants from immutable bundles',
      entry: 'api/src/thumbnail/handler.ts',
      thumbnailResources: true,
      timeoutSeconds: 120,
      environment: { ASSETS_BUCKET: ASSETS_BUCKET_NAME },
    });
    this.function.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['s3:GetObject'],
        resources: [
          `${arn}/private/templates/*/bundle.oh`,
          `${arn}/private/templates/*/bundle.mrec`,
          `${arn}/assets/templates/*/bundle.oh`,
          `${arn}/assets/templates/*/bundle.mrec`,
          `${arn}/private/templates/*/images/v1/index.json`,
          `${arn}/assets/templates/*/images/v1/index.json`,
          `${arn}/assets/templates/*/assets/screenshots/*.png`,
          `${arn}/assets/templates/*/assets/screenshots/*.webp`,
          `${arn}/assets/templates/*/assets/icon.png`,
          `${arn}/assets/templates/*/assets/icon.webp`,
        ],
      }),
    );
    this.function.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['s3:PutObject'],
        resources: [
          `${arn}/private/templates/*/assets/screenshots/thumbs/*.webp`,
          `${arn}/private/templates/*/assets/thumbs/*.webp`,
          `${arn}/private/templates/*/images/v1/index.json`,
          `${arn}/assets/templates/*/images/v1/index.json`,
          `${arn}/assets/templates/*/assets/screenshots/thumbs/*-640.webp`,
          `${arn}/assets/templates/*/assets/screenshots/thumbs/*-1080.webp`,
          `${arn}/assets/templates/*/assets/thumbs/cover-*.webp`,
          `${arn}/assets/templates/*/assets/screenshots/thumbs/*-400.webp`,
          `${arn}/assets/templates/*/assets/screenshots/thumbs/*-800.webp`,
          `${arn}/assets/templates/*/assets/thumbs/icon-256.webp`,
        ],
      }),
    );
    const permission = new lambda.CfnPermission(this, 'S3Permission', {
      action: 'lambda:InvokeFunction',
      functionName: this.function.functionArn,
      principal: 's3.amazonaws.com',
      sourceArn: arn,
      sourceAccount: Stack.of(this).account,
    });
    const resource = bucket.node.defaultChild as s3.CfnBucket;
    resource.notificationConfiguration = {
      lambdaConfigurations: [
        ...['.oh', '.mrec'].flatMap((suffix) =>
          ['private/templates/', 'assets/templates/'].map((prefix) => ({
            event: 's3:ObjectCreated:*',
            function: this.function.functionArn,
            filter: {
              s3Key: {
                rules: [
                  { name: 'prefix', value: prefix },
                  { name: 'suffix', value: suffix },
                ],
              },
            },
          })),
        ),
        ...['.png', '.webp'].map((suffix) => ({
          event: 's3:ObjectCreated:*',
          function: this.function.functionArn,
          filter: {
            s3Key: {
              rules: [
                { name: 'prefix', value: 'assets/templates/' },
                { name: 'suffix', value: suffix },
              ],
            },
          },
        })),
      ],
    };
    resource.addDependency(permission);
  }
}
