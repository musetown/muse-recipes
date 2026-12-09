import {
  Annotations,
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
import { ENV, PARAMETERS } from '@muse-recipes/auth/config';
import { Auth, GOOGLE_REDIRECT_URI, SIGN_IN_URL } from './auth';
import { Backend } from './backend';
import { BudgetAlerts } from './budget-alerts';
import { PROJECT_TAG, SITE_URL } from './config';
import { Database } from './database';
import { Edge } from './edge';
import { Storage } from './storage';

export interface MuseRecipesProdStackProps extends StackProps {
  /** The us-east-1 certificate for the apex and `www`, from `CertificateStack`. */
  readonly certificate: acm.ICertificate;
  /** The existing `muse-recipes.com` hosted zone, from `CertificateStack`. */
  readonly hostedZone: route53.IHostedZone;
  /** Email for alarms and budget alerts. Without it, neither notifies anyone. */
  readonly alertEmail?: string;
  /** Reserved concurrency for the MCP Lambda. Default: none reserved. */
  readonly mcpReservedConcurrency?: number;
}

/**
 * The production stack (DESIGN.md §3): everything regional, in us-west-1, plus
 * the CloudFront distribution and its DNS records. M2 is infrastructure and
 * auth plus the M3 API/MCP read handlers; product writes are deferred.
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
    // The API and MCP guards can verify tokens and read current roles/sessions.
    // They cannot read Google's secret or mutate auth/product records; rate counters are the only writes.
    for (const fn of [backend.apiFunction, backend.mcpFunction]) {
      fn.addEnvironment(ENV.issuer, SITE_URL);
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
          resources: [`${database.table.tableArn}/index/GSI1`],
        }),
      );
      fn.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ['dynamodb:UpdateItem'],
          resources: [database.table.tableArn],
          conditions: { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['RATE#*'] } },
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
    const edge = new Edge(this, 'Edge', {
      certificate: props.certificate,
      hostedZone: props.hostedZone,
      siteBucket: storage.siteBucket,
      assetsBucket: storage.assetsBucket,
      httpApi: backend.httpApi,
      mcpUrl: backend.mcpUrl,
    });
    this.distribution = edge.distribution;

    const alarms = new Alarms(this, 'Alarms', {
      httpApi: backend.httpApi,
      mcpFunction: backend.mcpFunction,
      functions: [backend.apiFunction, backend.mcpFunction, auth.function],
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
