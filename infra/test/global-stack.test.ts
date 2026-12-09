import { Annotations, Match } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { inventory, only, resourcesOf, synthesize } from './app';

const ALERT_EMAIL = 'alerts@example.com';
const TAG_ACTIVE = { 'muse-recipes:costAllocationTagActive': true };

const { stacks, global } = synthesize();

describe('GlobalStack', () => {
  it('lives in us-east-1, where CloudFront reports its metrics', () => {
    expect(stacks.global.region).toBe('us-east-1');
  });

  it('by default creates the CloudFront alarm and its topic, and nothing else', () => {
    expect(inventory(global)).toEqual({
      'AWS::CloudWatch::Alarm': 1,
      'AWS::SNS::Topic': 1,
      'AWS::SNS::TopicPolicy': 1,
    });
  });

  // DESIGN.md §3.10, alarm 5.
  it('5. CloudFront 5xx: rate above 1% over 15 minutes, on the distribution in the main stack', () => {
    expect(only(global, 'AWS::CloudWatch::Alarm').Properties).toEqual({
      AlarmName: 'muse-recipes-prod-cloudfront-5xx',
      AlarmDescription: expect.any(String) as unknown,
      Namespace: 'AWS/CloudFront',
      MetricName: '5xxErrorRate',
      Dimensions: [
        {
          Name: 'DistributionId',
          Value: {
            'Fn::GetStackOutput': expect.objectContaining({
              StackName: 'MuseRecipesProd',
              Region: 'us-west-1',
            }) as unknown,
          },
        },
        { Name: 'Region', Value: 'Global' },
      ],
      Statistic: 'Average',
      Period: 900,
      EvaluationPeriods: 1,
      ComparisonOperator: 'GreaterThanThreshold',
      Threshold: 1,
      TreatMissingData: 'notBreaching',
      AlarmActions: [{ Ref: Object.keys(resourcesOf(global, 'AWS::SNS::Topic'))[0] }],
    });
  });

  it('lets CloudWatch publish to its topic, for this project’s alarms in us-east-1 only', () => {
    const policy = only(global, 'AWS::SNS::TopicPolicy').Properties.PolicyDocument as {
      Statement: { Effect: string; Principal: unknown; Condition: unknown }[];
    };
    expect(policy.Statement.filter((s) => s.Effect === 'Allow')).toEqual([
      expect.objectContaining({
        Principal: { Service: 'cloudwatch.amazonaws.com' },
        Condition: {
          ArnLike: {
            'aws:SourceArn': {
              'Fn::Join': [
                '',
                [
                  'arn:aws:cloudwatch:us-east-1:',
                  { Ref: 'AWS::AccountId' },
                  ':alarm:muse-recipes-prod-*',
                ],
              ],
            },
          },
        },
      }),
    ]);
  });

  it('emails the alert address when one is supplied', () => {
    const withEmail = synthesize({ alertEmail: ALERT_EMAIL }).global;
    expect(inventory(withEmail)).toEqual({ ...inventory(global), 'AWS::SNS::Subscription': 1 });
    withEmail.hasResourceProperties('AWS::SNS::Subscription', {
      Protocol: 'email',
      Endpoint: ALERT_EMAIL,
    });
  });

  describe('cost anomaly alerts', () => {
    it('are left out, with a note, until the cost allocation tag is active', () => {
      const off = synthesize({ alertEmail: ALERT_EMAIL });
      off.global.resourceCountIs('AWS::CE::AnomalyMonitor', 0);
      off.global.resourceCountIs('AWS::CE::AnomalySubscription', 0);
      Annotations.fromStack(off.stacks.global).hasInfo(
        '*',
        Match.stringLikeRegexp('costAllocationTagActive'),
      );
    });

    it('need an alert email as well', () => {
      const noEmail = synthesize(TAG_ACTIVE).global;
      noEmail.resourceCountIs('AWS::CE::AnomalyMonitor', 0);
      noEmail.resourceCountIs('AWS::CE::AnomalySubscription', 0);
    });

    it('watch only cost tagged project=muse-recipes', () => {
      const on = synthesize({ ...TAG_ACTIVE, alertEmail: ALERT_EMAIL }).global;
      const monitor = only(on, 'AWS::CE::AnomalyMonitor').Properties;
      expect(monitor).toMatchObject({ MonitorName: 'muse-recipes-cost', MonitorType: 'CUSTOM' });
      expect(JSON.parse(String(monitor.MonitorSpecification))).toEqual({
        Tags: { Key: 'project', Values: ['muse-recipes'] },
      });
    });

    it('email a daily summary of anomalies of $5 or more', () => {
      const on = synthesize({ ...TAG_ACTIVE, alertEmail: ALERT_EMAIL }).global;
      const subscription = only(on, 'AWS::CE::AnomalySubscription').Properties;
      expect(subscription).toMatchObject({
        SubscriptionName: 'muse-recipes-cost-anomalies',
        Frequency: 'DAILY',
        Subscribers: [{ Type: 'EMAIL', Address: ALERT_EMAIL }],
        MonitorArnList: [
          {
            'Fn::GetAtt': [
              Object.keys(resourcesOf(on, 'AWS::CE::AnomalyMonitor'))[0],
              'MonitorArn',
            ],
          },
        ],
      });
      expect(JSON.parse(String(subscription.ThresholdExpression))).toEqual({
        Dimensions: {
          Key: 'ANOMALY_TOTAL_IMPACT_ABSOLUTE',
          MatchOptions: ['GREATER_THAN_OR_EQUAL'],
          Values: ['5'],
        },
      });
    });
  });
});
