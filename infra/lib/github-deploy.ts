import {
  CfnOutput,
  Stack,
  aws_iam as iam,
  type aws_cloudfront as cloudfront,
  type aws_s3 as s3,
} from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { TABLE_NAME, STACK_NAMES, PRIMARY_REGION, GLOBAL_REGION } from './config';

/** No account-wide bootstrap deploy-role assumption: CFN calls are restricted
 * to our three stacks. Only CloudFormation can receive the existing execution
 * roles. Their policies remain an operator-owned bootstrap trust boundary. */
export class GithubDeploy extends Construct {
  constructor(
    scope: Construct,
    id: string,
    site: s3.Bucket,
    distribution: cloudfront.IDistribution,
  ) {
    super(scope, id);
    const stack = Stack.of(this),
      { account, partition } = stack;
    // An account can have only one provider for this URL. Reuse the shared
    // provider by default; the conductor can opt into creation if it is absent.
    const providerArn =
      stack.node.tryGetContext('muse-recipes:createGithubProvider') === 'true'
        ? new iam.CfnOIDCProvider(this, 'Provider', {
            url: 'https://token.actions.githubusercontent.com',
            clientIdList: ['sts.amazonaws.com'],
          }).attrArn
        : `arn:${partition}:iam::${account}:oidc-provider/token.actions.githubusercontent.com`;
    const role = new iam.Role(this, 'Role', {
      roleName: 'muse-recipes-prod-github-deploy',
      assumedBy: new iam.FederatedPrincipal(
        providerArn,
        {
          StringEquals: {
            'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
            // GitHub's immutable subject includes verified owner/repository IDs.
            'token.actions.githubusercontent.com:sub':
              'repo:musetown@366251900/muse-recipes@1487732744:ref:refs/heads/main',
          },
        },
        'sts:AssumeRoleWithWebIdentity',
      ),
      description: 'Main-only Muse Recipes deployment; no runtime secrets or user content access',
    });
    const allow = (
      actions: string[],
      resources: string[],
      conditions?: Record<string, Record<string, string | string[]>>,
    ) => role.addToPolicy(new iam.PolicyStatement({ actions, resources, conditions }));
    const stacks = [
      [STACK_NAMES.certificate, GLOBAL_REGION],
      [STACK_NAMES.main, PRIMARY_REGION],
      [STACK_NAMES.global, GLOBAL_REGION],
    ];
    allow(
      [
        'cloudformation:CreateStack',
        'cloudformation:UpdateStack',
        'cloudformation:DescribeStacks',
        'cloudformation:DescribeStackEvents',
        'cloudformation:GetTemplate',
        'cloudformation:GetTemplateSummary',
        'cloudformation:DescribeStackResources',
        'cloudformation:ListStackResources',
        'cloudformation:ContinueUpdateRollback',
        'cloudformation:RollbackStack',
      ],
      stacks.map(
        ([name, region]) => `arn:${partition}:cloudformation:${region}:${account}:stack/${name}/*`,
      ),
    );
    for (const region of [PRIMARY_REGION, GLOBAL_REGION]) {
      allow(
        ['iam:PassRole'],
        [`arn:${partition}:iam::${account}:role/cdk-hnb659fds-cfn-exec-role-${account}-${region}`],
        { StringEquals: { 'iam:PassedToService': 'cloudformation.amazonaws.com' } },
      );
      allow(
        ['ssm:GetParameter'],
        [`arn:${partition}:ssm:${region}:${account}:parameter/cdk-bootstrap/hnb659fds/version`],
      );
      const bucket = `arn:${partition}:s3:::cdk-hnb659fds-assets-${account}-${region}`;
      allow(['s3:GetBucketLocation', 's3:ListBucket'], [bucket]);
      allow(['s3:GetObject', 's3:PutObject'], [`${bucket}/muse-recipes/*`]);
    }
    const tableArn = `arn:${partition}:dynamodb:${PRIMARY_REGION}:${account}:table/${TABLE_NAME}`;
    allow(['dynamodb:Scan'], [tableArn]);
    allow(['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:ConditionCheckItem'], [tableArn], {
      'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['TEMPLATE#*', 'SHORT#*'] },
    });
    allow(['s3:GetBucketLocation', 's3:ListBucket'], [site.bucketArn]);
    allow(['s3:GetObject', 's3:PutObject', 's3:DeleteObject'], [site.arnForObjects('*')]);
    allow(
      ['cloudfront:CreateInvalidation', 'cloudfront:GetInvalidation'],
      [distribution.distributionArn],
    );
    new CfnOutput(stack, 'GithubDeployRoleArn', {
      value: role.roleArn,
      description:
        'GitHub variable AWS_DEPLOY_ROLE_ARN (conductor installs role before enabling workflow)',
    });
  }
}
