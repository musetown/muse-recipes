import { Annotations, Match } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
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
      'AWS::Lambda::Function': 5,
      'AWS::Lambda::Permission': 16,
      'AWS::Lambda::Url': 1,
      'AWS::IAM::Role': 6,
      'AWS::IAM::Policy': 6,
      'AWS::Logs::LogGroup': 5,
      'AWS::ApiGatewayV2::Api': 1,
      'AWS::ApiGatewayV2::Integration': 2,
      'AWS::ApiGatewayV2::Route': 12,
      'AWS::Events::Rule': 1,
      'AWS::ApiGatewayV2::Stage': 1,
      // Edge
      'AWS::CloudFront::Distribution': 1,
      'AWS::CloudFront::Function': 1,
      'AWS::CloudFront::OriginAccessControl': 1,
      'AWS::CloudFront::ResponseHeadersPolicy': 2,
      'AWS::Route53::RecordSet': 4,
      // Alarms
      'AWS::CloudWatch::Alarm': 5,
      'AWS::Logs::MetricFilter': 1,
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
    main.resourceCountIs('AWS::IAM::Policy', 6);
    const lambdaRoles = Object.values(resourcesOf(main, 'AWS::IAM::Role')).filter((r) =>
      JSON.stringify(r.Properties.AssumeRolePolicyDocument).includes('lambda.amazonaws.com'),
    );
    expect(lambdaRoles).toHaveLength(5);
    for (const role of lambdaRoles) expect(role.Properties.ManagedPolicyArns).toBeDefined();
  });

  it('outputs what a deploy and a sign-in test need', () => {
    const outputs = main.findOutputs('*');
    expect(outputs).toMatchObject({
      SiteUrl: { Value: 'https://muse-recipes.com' },
      GoogleRedirectUri: {
        Value: 'https://muse-recipes.com/api/auth/google/callback',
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
