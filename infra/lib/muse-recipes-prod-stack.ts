import {
  Annotations,
  CfnOutput,
  CfnParameter,
  SecretValue,
  Stack,
  type StackProps,
  type aws_certificatemanager as acm,
  type aws_cloudfront as cloudfront,
  type aws_route53 as route53,
} from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { Alarms } from './alarms';
import { Auth, GOOGLE_REDIRECT_URI } from './auth';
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
 * auth only; the API and MCP Lambdas are placeholders until M3.
 *
 * Two deploy inputs are CloudFormation parameters, so neither is ever in git or
 * in the synthesized template: the Google OAuth client ID and its secret.
 * CloudFormation remembers both, so they are passed on the first deploy only.
 */
export class MuseRecipesProdStack extends Stack {
  readonly distribution: cloudfront.IDistribution;

  constructor(scope: Construct, id: string, props: MuseRecipesProdStackProps) {
    super(scope, id, { ...props, tags: { ...props.tags, [PROJECT_TAG.key]: PROJECT_TAG.value } });

    const googleClientId = new CfnParameter(this, 'GoogleClientId', {
      type: 'String',
      description: 'Client ID of the Google OAuth client that Cognito signs users in with.',
      allowedPattern: '^[0-9]+-[0-9a-z]+\\.apps\\.googleusercontent\\.com$',
      constraintDescription: 'must look like 1234567890-abc123.apps.googleusercontent.com',
    });
    const googleClientSecret = new CfnParameter(this, 'GoogleClientSecret', {
      type: 'String',
      description: 'Client secret of that Google OAuth client. Stored only in Cognito.',
      noEcho: true,
      minLength: 1,
    });

    const storage = new Storage(this, 'Storage');
    const database = new Database(this, 'Database');
    const auth = new Auth(this, 'Auth', {
      googleClientId: googleClientId.valueAsString,
      googleClientSecret: SecretValue.cfnParameter(googleClientSecret),
    });
    const backend = new Backend(this, 'Backend', {
      mcpReservedConcurrency: props.mcpReservedConcurrency,
    });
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
      functions: [backend.apiFunction, backend.mcpFunction],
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
    output('UserPoolId', auth.userPool.userPoolId, 'Cognito user pool.');
    output(
      'UserPoolClientId',
      auth.client.userPoolClientId,
      'Cognito app client (public, no secret).',
    );
    output('SignInUrl', auth.signInUrl, 'Open to test Google sign-in through the Hosted UI.');
    output(
      'GoogleRedirectUri',
      GOOGLE_REDIRECT_URI,
      'Authorized redirect URI for the Google OAuth client.',
    );
    output('AlarmTopicArn', alarms.topic.topicArn, 'SNS topic the regional alarms notify.');
  }
}
