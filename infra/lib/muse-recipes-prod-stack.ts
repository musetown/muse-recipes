import {
  Annotations,
  Duration,
  aws_events as events,
  aws_events_targets as eventTargets,
  CfnOutput,
  CfnParameter,
  Stack,
  type StackProps,
  type aws_certificatemanager as acm,
  type aws_cloudfront as cloudfront,
  type aws_route53 as route53,
  aws_iam as iam,
} from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { Alarms } from './alarms';
import { ENV, PARAMETERS, TABLE_PARTITIONS } from '@muse-recipes/auth/config';
import { Auth, GOOGLE_REDIRECT_URI, SIGN_IN_URL } from './auth';
import { Backend, nodeFunction } from './backend';
import { BudgetAlerts } from './budget-alerts';
import { ADMIN_URL, PROJECT_TAG, SITE_URL } from './config';
import { AdminEdge } from './admin-edge';
import { Database } from './database';
import { Edge } from './edge';
import { Storage } from './storage';
import { GithubDeploy } from './github-deploy';
import { Thumbnails } from './thumbnails';

/** SecureString holding the Anthropic API key; must exist in this stack's region. */
const MODERATION_KEY_PARAMETER = '/ohhana/prod/anthropic-api-key';

export interface MuseRecipesProdStackProps extends StackProps {
  /** The us-east-1 certificate for the apex and `www`, from `CertificateStack`. */
  readonly certificate: acm.ICertificate;
  /** The us-east-1 certificate for `admin.ohhana.ai`, from `CertificateStack`. */
  readonly adminCertificate: acm.ICertificate;
  /** The verified `ohhana.ai` hosted zone, from `CertificateStack`. */
  readonly hostedZone: route53.IHostedZone;
  readonly legacyHostedZone: route53.IHostedZone;
  /** Email for alarms and budget alerts. Without it, neither notifies anyone. */
  readonly alertEmail?: string;
  /** Reserved concurrency for the MCP Lambda. Default: none reserved. */
  readonly mcpReservedConcurrency?: number;
}

/**
 * The production stack (DESIGN.md §3): everything regional, in us-west-1, plus
 * the CloudFront distribution and its DNS records. M2 is infrastructure and
 * auth, catalog and M5 account/upload/review handlers.
 *
 * Auth is our own (DESIGN.md §3.6, Dec 9), with no paid user pool. The Google OAuth client
 * ID is a CloudFormation parameter, passed on the first deploy and remembered.
 * The two secrets, the JWT signing key and the Google client secret, are SSM
 * SecureStrings made by hand; this stack only names them.
 */
export class MuseRecipesProdStack extends Stack {
  readonly distribution: cloudfront.IDistribution;

  constructor(scope: Construct, id: string, props: MuseRecipesProdStackProps) {
    super(scope, id, { ...props, tags: { ...props.tags, [PROJECT_TAG.key]: PROJECT_TAG.value } });

    const googleClientId = new CfnParameter(this, 'GoogleClientId', {
      type: 'String',
      description: 'Client ID of the Google OAuth client users sign in with.',
      allowedPattern: '^[0-9]+-[0-9a-z]+\\.apps\\.googleusercontent\\.com$',
      constraintDescription: 'must look like 1234567890-abc123.apps.googleusercontent.com',
    });

    const storage = new Storage(this, 'Storage');
    const thumbnails = new Thumbnails(this, 'Thumbnails', storage.assetsBucket);
    const database = new Database(this, 'Database');
    const backend = new Backend(this, 'Backend', {
      mcpReservedConcurrency: props.mcpReservedConcurrency,
    });
    const auth = new Auth(this, 'Auth', {
      httpApi: backend.httpApi,
      stage: backend.stage,
      table: database.table,
      googleClientId: googleClientId.valueAsString,
    });
    const purge = nodeFunction(this, 'AccountPurge', {
      functionName: 'muse-recipes-prod-account-purge',
      description: 'Complete account deletion after the 30-day grace period',
      entry: 'api/src/product/runtime.ts',
      productResources: true,
      timeoutSeconds: 300,
      environment: {
        TABLE_NAME: database.table.tableName,
        ASSETS_BUCKET: storage.assetsBucket.bucketName,
      },
    });
    new events.Rule(this, 'AccountPurgeSchedule', {
      schedule: events.Schedule.rate(Duration.hours(1)),
      targets: [new eventTargets.LambdaFunction(purge, { retryAttempts: 2 })],
    });
    // The API and MCP guards can verify tokens and read current roles/sessions.
    // Product writes are scoped by partition family and object prefix; Google's secret remains auth-only.
    for (const fn of [backend.apiFunction, backend.mcpFunction]) {
      const isApi = fn === backend.apiFunction;
      fn.addEnvironment(ENV.issuer, SITE_URL);
      fn.addEnvironment('ASSETS_BUCKET', storage.assetsBucket.bucketName);
      fn.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ['s3:GetObject', 's3:PutObject'],
          resources: ['drafts/*', 'private/templates/*'].map((prefix) =>
            storage.assetsBucket.arnForObjects(prefix),
          ),
        }),
      );
      fn.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ['s3:GetObject'],
          resources: ['private/retained/*', 'assets/templates/*'].map((prefix) =>
            storage.assetsBucket.arnForObjects(prefix),
          ),
        }),
      );
      fn.addEnvironment(ENV.tableName, database.table.tableName);
      fn.addEnvironment(ENV.signingKeyParameter, PARAMETERS.signingKey);
      fn.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ['dynamodb:GetItem'],
          resources: [database.table.tableArn],
        }),
      );
      fn.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ['dynamodb:Query'],
          resources: [
            database.table.tableArn,
            ...['GSI1', 'GSI2', ...(isApi ? ['GSI3'] : [])].map(
              (index) => `${database.table.tableArn}/index/${index}`,
            ),
          ],
        }),
      );
      fn.addToRolePolicy(
        new iam.PolicyStatement({
          actions: [
            'dynamodb:PutItem',
            'dynamodb:UpdateItem',
            'dynamodb:DeleteItem',
            'dynamodb:ConditionCheckItem',
          ],
          resources: [database.table.tableArn],
          conditions: {
            'ForAllValues:StringLike': {
              'dynamodb:LeadingKeys': TABLE_PARTITIONS[isApi ? 'api' : 'mcp'].map(
                (family) => `${family}*`,
              ),
            },
          },
        }),
      );
      fn.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ['ssm:GetParameter'],
          resources: [
            `arn:${this.partition}:ssm:${this.region}:${this.account}:parameter${PARAMETERS.signingKey}`,
          ],
        }),
      );
    }
    // Submitting publishes the template's share files under assets/templates/
    // (unlisted share link). Both the website (API) and MCP submit_template do it.
    for (const fn of [backend.apiFunction, backend.mcpFunction])
      fn.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ['s3:PutObject'],
          resources: [storage.assetsBucket.arnForObjects('assets/templates/*')],
        }),
      );
    backend.apiFunction.addEnvironment('SITE_BUCKET', storage.siteBucket.bucketName);
    backend.apiFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['s3:GetObject'],
        resources: [storage.siteBucket.arnForObjects('page-assets.json')],
      }),
    );
    purge.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:PutItem', 'dynamodb:DeleteItem'],
        resources: [database.table.tableArn],
        conditions: {
          'ForAllValues:StringLike': {
            'dynamodb:LeadingKeys': TABLE_PARTITIONS.purge.map((family) => `${family}*`),
          },
        },
      }),
    );
    purge.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:Query'],
        resources: ['GSI2', 'GSI3'].map((index) => `${database.table.tableArn}/index/${index}`),
        conditions: {
          'ForAllValues:StringLike': {
            'dynamodb:LeadingKeys': [
              'DELETION#pending',
              'TEMPLATE_DELETION#pending',
              'INSTALL#expiry',
              'OWNER#*',
              'ACTOR#*',
            ],
          },
        },
      }),
    );
    purge.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject', 's3:DeleteObjectVersion'],
        resources: ['drafts/*', 'private/*', 'assets/templates/*'].map((prefix) =>
          storage.assetsBucket.arnForObjects(prefix),
        ),
      }),
    );
    purge.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['s3:ListBucketVersions'],
        resources: [storage.assetsBucket.bucketArn],
        conditions: {
          StringLike: { 's3:prefix': ['drafts/*', 'private/*', 'assets/templates/*'] },
        },
      }),
    );
    // The automated review of submissions. It runs apart from the request that
    // submits: Sonnet needs up to a minute on a long template, and a failed call
    // is retried on the next run instead of leaving the report pending forever.
    // The key is a SecureString in this stack's region (us-west-1), created by hand.
    const moderation = nodeFunction(this, 'Moderation', {
      functionName: 'muse-recipes-prod-moderation',
      description: 'Automated Sonnet review of queued submissions, with retries',
      entry: 'api/src/product/moderation-worker.ts',
      productResources: true,
      timeoutSeconds: 300,
      environment: {
        TABLE_NAME: database.table.tableName,
        ASSETS_BUCKET: storage.assetsBucket.bucketName,
      },
    });
    new events.Rule(this, 'ModerationSchedule', {
      schedule: events.Schedule.rate(Duration.minutes(1)),
      targets: [new eventTargets.LambdaFunction(moderation, { retryAttempts: 0 })],
    });
    moderation.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:GetItem', 'dynamodb:PutItem'],
        resources: [database.table.tableArn],
        conditions: {
          'ForAllValues:StringLike': {
            'dynamodb:LeadingKeys': TABLE_PARTITIONS.moderation.map((family) => `${family}*`),
          },
        },
      }),
    );
    moderation.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:Query'],
        resources: [`${database.table.tableArn}/index/GSI3`],
        conditions: {
          'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['REVIEW#pending'] },
        },
      }),
    );
    moderation.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['s3:GetObject'],
        resources: [storage.assetsBucket.arnForObjects('private/templates/*')],
      }),
    );
    moderation.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [
          `arn:${this.partition}:ssm:${this.region}:${this.account}:parameter${MODERATION_KEY_PARAMETER}`,
        ],
      }),
    );
    const edge = new Edge(this, 'Edge', {
      certificate: props.certificate,
      hostedZone: props.hostedZone,
      legacyHostedZone: props.legacyHostedZone,
      siteBucket: storage.siteBucket,
      assetsBucket: storage.assetsBucket,
      httpApi: backend.httpApi,
      mcpUrl: backend.mcpUrl,
    });
    this.distribution = edge.distribution;
    new AdminEdge(this, 'AdminEdge', {
      certificate: props.adminCertificate,
      hostedZone: props.hostedZone,
      siteBucket: storage.siteBucket,
      bucketAccess: edge.bucketAccess,
      httpApi: backend.httpApi,
      mcpUrl: backend.mcpUrl,
    });
    // The admin console counts and searches users: one bounded read of the table.
    backend.apiFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:Scan'],
        resources: [database.table.tableArn],
      }),
    );
    new GithubDeploy(this, 'GithubDeploy', storage.siteBucket, edge.distribution);

    const alarms = new Alarms(this, 'Alarms', {
      httpApi: backend.httpApi,
      mcpFunction: backend.mcpFunction,
      functions: [
        backend.apiFunction,
        backend.mcpFunction,
        auth.function,
        purge,
        thumbnails.function,
        moderation,
      ],
      table: database.table,
      alertEmail: props.alertEmail,
    });

    if (props.alertEmail) {
      new BudgetAlerts(this, 'BudgetAlerts', {
        email: props.alertEmail,
        costAllocationTag: PROJECT_TAG,
      });
    } else {
      Annotations.of(this).addWarningV2(
        'muse-recipes:no-alert-email',
        'No alertEmail context: the alarms notify no one and the $10/$20 budget alerts ' +
          'are not in this template. Pass -c alertEmail=<address> on any real deploy.',
      );
    }

    const output = (name: string, value: string, description: string) =>
      new CfnOutput(this, name, { value, description });

    output('SiteUrl', SITE_URL, 'The site.');
    output('AdminUrl', ADMIN_URL, 'The admin console. Admin role only.');
    output(
      'DistributionId',
      edge.distribution.distributionId,
      'For the site deploy: invalidations.',
    );
    output(
      'SiteBucketName',
      storage.siteBucket.bucketName,
      'For the site deploy: the build goes here.',
    );
    output('AssetsBucketName', storage.assetsBucket.bucketName, 'User content.');
    output('TableName', database.table.tableName, 'The single DynamoDB table.');
    output('SignInUrl', SIGN_IN_URL, 'Open to test Google sign-in once the secrets are in place.');
    output(
      'GoogleRedirectUri',
      GOOGLE_REDIRECT_URI,
      'Authorized redirect URI for the Google OAuth client.',
    );
    output(
      'SigningKeyParameter',
      PARAMETERS.signingKey,
      'SSM SecureString to create by hand: at least 32 random bytes, signs every JWT.',
    );
    output(
      'GoogleClientSecretParameter',
      PARAMETERS.googleClientSecret,
      'SSM SecureString to create by hand: the Google OAuth client secret.',
    );
    output('AlarmTopicArn', alarms.topic.topicArn, 'SNS topic the regional alarms notify.');
  }
}
