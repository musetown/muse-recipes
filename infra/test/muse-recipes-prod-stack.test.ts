import { Annotations, Match } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { TABLE_PARTITIONS } from '@muse-recipes/auth/config';
import { inventory, resourcesOf, synthesize } from './app';

const ALERT_EMAIL = 'alerts@example.com';

const { stacks, main } = synthesize();
const withEmail = synthesize({ alertEmail: ALERT_EMAIL });

describe('MuseRecipesProdStack', () => {
  it('is pinned to us-west-1 and tagged for cost allocation', () => {
    expect(stacks.main.region).toBe('us-west-1');
    expect(stacks.main.tags.tagValues()).toEqual({ project: 'muse-recipes' });
  });

  // The whole shape of the stack. A change to what a deploy creates has to
  // change this list, so it cannot slip in unnoticed.
  it('creates exactly these resources', () => {
    expect(inventory(main)).toEqual({
      // Storage
      'AWS::S3::Bucket': 2,
      'AWS::S3::BucketPolicy': 2,
      // Database
      'AWS::DynamoDB::Table': 1,
      // Backend
      'AWS::Lambda::Function': 6,
      'AWS::Lambda::Permission': 18,
      'AWS::Lambda::Url': 1,
      'AWS::IAM::Role': 7,
      'AWS::IAM::Policy': 7,
      'AWS::Logs::LogGroup': 6,
      'AWS::ApiGatewayV2::Api': 1,
      'AWS::ApiGatewayV2::Integration': 2,
      'AWS::ApiGatewayV2::Route': 13,
      'AWS::Events::Rule': 2,
      'AWS::ApiGatewayV2::Stage': 1,
      // Edge
      'AWS::CloudFront::Distribution': 2,
      'AWS::CloudFront::Function': 2,
      'AWS::CloudFront::OriginAccessControl': 1,
      'AWS::CloudFront::ResponseHeadersPolicy': 5,
      'AWS::Route53::RecordSet': 10,
      // Alarms
      'AWS::CloudWatch::Alarm': 6,
      'AWS::Logs::MetricFilter': 7,
      'AWS::SNS::Topic': 1,
      'AWS::SNS::TopicPolicy': 1,
    });
  });

  it('adds only the email subscription and the budget when an alert email is supplied', () => {
    expect(inventory(withEmail.main)).toEqual({
      ...inventory(main),
      'AWS::SNS::Subscription': 1,
      'AWS::Budgets::Budget': 1,
    });
    withEmail.main.hasResourceProperties('AWS::SNS::Subscription', {
      Protocol: 'email',
      Endpoint: ALERT_EMAIL,
    });
    withEmail.main.hasResourceProperties('AWS::Budgets::Budget', {
      Budget: { CostFilters: { TagKeyValue: ['user:project$muse-recipes'] } },
    });
    Annotations.fromStack(withEmail.stacks.main).hasNoWarning('*', Match.anyValue());
  });

  it('warns when no alert email is supplied', () => {
    Annotations.fromStack(stacks.main).hasWarning('*', Match.stringLikeRegexp('alertEmail'));
  });

  it('takes only the Google client ID as a parameter, without a default', () => {
    const parameters = main.findParameters('*');
    delete parameters.BootstrapVersion; // CDK's own
    expect(Object.keys(parameters).sort()).toEqual(['GoogleClientId']);
    expect(parameters.GoogleClientId).not.toHaveProperty('Default');
    expect(parameters.GoogleClientId).not.toHaveProperty('NoEcho');
  });

  it('gives Lambda roles logging plus explicitly scoped auth policies', () => {
    main.resourceCountIs('AWS::IAM::Policy', 7);
    const lambdaRoles = Object.values(resourcesOf(main, 'AWS::IAM::Role')).filter((r) =>
      JSON.stringify(r.Properties.AssumeRolePolicyDocument).includes('lambda.amazonaws.com'),
    );
    expect(lambdaRoles).toHaveLength(6);
    for (const role of lambdaRoles) expect(role.Properties.ManagedPolicyArns).toBeDefined();
  });

  // Product code is tested against TABLE_PARTITIONS (api/test/support/products.ts);
  // the deployed roles must grant exactly those key families, or writes fail only in prod.
  it('scopes product table access to the shared key families of each role', () => {
    const functions = resourcesOf(main, 'AWS::Lambda::Function');
    const leadingKeys = (functionName: string) => {
      const fn = Object.values(functions).find((f) => f.Properties.FunctionName === functionName);
      const role = (fn?.Properties.Role as { 'Fn::GetAtt': [string, string] })['Fn::GetAtt'][0];
      const statements = Object.values(resourcesOf(main, 'AWS::IAM::Policy'))
        .filter((p) => JSON.stringify(p.Properties.Roles).includes(`"${role}"`))
        .flatMap(
          (p) =>
            (p.Properties.PolicyDocument as { Statement: Record<string, unknown>[] }).Statement,
        )
        .filter((s) => {
          const resource = JSON.stringify(s.Resource);
          return resource.includes('DatabaseTable') && !resource.includes('/index/');
        });
      return statements.flatMap((s) => {
        const keys = (s.Condition as Record<string, Record<string, string[]>> | undefined)?.[
          'ForAllValues:StringLike'
        ]?.['dynamodb:LeadingKeys'];
        return keys ? [{ actions: [s.Action].flat().sort(), keys }] : [];
      });
    };
    const writes = [
      'dynamodb:ConditionCheckItem',
      'dynamodb:DeleteItem',
      'dynamodb:PutItem',
      'dynamodb:UpdateItem',
    ];
    expect(leadingKeys('muse-recipes-prod-api')).toEqual([
      { actions: writes, keys: TABLE_PARTITIONS.api.map((f) => `${f}*`) },
    ]);
    expect(leadingKeys('muse-recipes-prod-mcp')).toEqual([
      { actions: writes, keys: TABLE_PARTITIONS.mcp.map((f) => `${f}*`) },
    ]);
    expect(leadingKeys('muse-recipes-prod-account-purge')).toEqual([
      {
        actions: ['dynamodb:DeleteItem', 'dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:Query'],
        keys: TABLE_PARTITIONS.purge.map((f) => `${f}*`),
      },
    ]);
    expect(leadingKeys('muse-recipes-prod-moderation')).toEqual([
      {
        actions: ['dynamodb:GetItem', 'dynamodb:PutItem'],
        keys: TABLE_PARTITIONS.moderation.map((f) => `${f}*`),
      },
    ]);
    // The families that a public username claim and an anonymous install write.
    for (const role of ['api', 'mcp'] as const)
      expect(TABLE_PARTITIONS[role]).toEqual(
        expect.arrayContaining(['USERNAME#', 'ANON_INSTALL#']),
      );
  });

  // Regression (submit_template 500, 2026-12-10): submit publishes share files to
  // assets/templates/ from whichever function serves it. MCP lacked the write.
  it('lets both the API and MCP functions publish share files under assets/templates/', () => {
    const functions = resourcesOf(main, 'AWS::Lambda::Function');
    const writes = (functionName: string) => {
      const fn = Object.values(functions).find((f) => f.Properties.FunctionName === functionName);
      const role = (fn?.Properties.Role as { 'Fn::GetAtt': [string, string] })['Fn::GetAtt'][0];
      return Object.values(resourcesOf(main, 'AWS::IAM::Policy'))
        .filter((p) => JSON.stringify(p.Properties.Roles).includes(`"${role}"`))
        .flatMap(
          (p) =>
            (p.Properties.PolicyDocument as { Statement: Record<string, unknown>[] }).Statement,
        )
        .filter((s) => s.Effect === 'Allow' && [s.Action].flat().includes('s3:PutObject'))
        .map((s) => JSON.stringify(s.Resource));
    };
    for (const name of ['muse-recipes-prod-api', 'muse-recipes-prod-mcp']) {
      const resources = writes(name);
      expect(resources.some((r) => r.includes('/assets/templates/*'))).toBe(true);
      // Scoped: no bucket-wide write.
      expect(resources.every((r) => !/AssetsBucket[^"]*"[^/]*\/\*"/.test(r))).toBe(true);
    }
  });
  it('outputs what a deploy and a sign-in test need', () => {
    const outputs = main.findOutputs('*');
    expect(outputs).toMatchObject({
      SiteUrl: { Value: 'https://ohhana.ai' },
      AdminUrl: { Value: 'https://admin.ohhana.ai' },
      GoogleRedirectUri: {
        Value: 'https://ohhana.ai/api/auth/google/callback',
      },
    });
    for (const name of [
      'DistributionId',
      'SiteBucketName',
      'AssetsBucketName',
      'TableName',
      'SigningKeyParameter',
      'GoogleClientSecretParameter',
      'SignInUrl',
      'AlarmTopicArn',
    ]) {
      expect(outputs).toHaveProperty(name);
    }
  });
});
