import { describe, expect, it } from 'vitest';
import { only, resourcesOf, synthesize, type Resource } from './app';

const { main } = synthesize();

const alarms = Object.values(resourcesOf(main, 'AWS::CloudWatch::Alarm'));
const alarm = (name: string): Resource => {
  const found = alarms.find((a) => a.Properties.AlarmName === `muse-recipes-prod-${name}`);
  if (!found) throw new Error(`No alarm named ${name}`);
  return found;
};
const idOf = (type: string, where: (p: Record<string, unknown>) => boolean = () => true) =>
  Object.entries(resourcesOf(main, type)).find(([, r]) => where(r.Properties))?.[0];

const topicId = idOf('AWS::SNS::Topic');
const mcpFunctionId = idOf(
  'AWS::Lambda::Function',
  (p) => p.FunctionName === 'muse-recipes-prod-mcp',
);
const apiFunctionId = idOf(
  'AWS::Lambda::Function',
  (p) => p.FunctionName === 'muse-recipes-prod-api',
);
const tableId = idOf('AWS::DynamoDB::Table');
const authFunctionId = idOf(
  'AWS::Lambda::Function',
  (p) => p.FunctionName === 'muse-recipes-prod-auth',
);

interface MetricQuery {
  Id: string;
  Expression?: string;
  ReturnData?: boolean;
  MetricStat?: {
    Metric: {
      Namespace: string;
      MetricName: string;
      Dimensions: { Name: string; Value: unknown }[];
    };
    Period: number;
    Stat: string;
  };
}
const queries = (a: Resource) => a.Properties.Metrics as MetricQuery[];
/** "MetricName dim=value,..." for each metric an expression alarm reads. */
const inputs = (a: Resource) =>
  queries(a)
    .filter((q) => q.MetricStat)
    .map((q) => q.MetricStat?.Metric)
    .map((m) => ({
      namespace: m?.Namespace,
      metric: m?.MetricName,
      dimensions: Object.fromEntries((m?.Dimensions ?? []).map((d) => [d.Name, d.Value])),
    }));

// DESIGN.md §3.10. Alarm 5 (CloudFront) is in global-stack.test.ts.
describe('Alarms', () => {
  it('has the four regional alarm conditions, the MCP one as two alarms', () => {
    expect(alarms.map((a) => a.Properties.AlarmName).sort()).toEqual([
      'muse-recipes-prod-api-5xx',
      'muse-recipes-prod-dynamodb-throttles',
      'muse-recipes-prod-harvest-detected',
      'muse-recipes-prod-lambda-throttles',
      'muse-recipes-prod-mcp-error-logs',
      'muse-recipes-prod-mcp-latency',
    ]);
  });

  it('sends every alarm to the topic, checks one period, and treats silence as healthy', () => {
    for (const a of alarms) {
      expect(a.Properties).toMatchObject({
        AlarmActions: [{ Ref: topicId }],
        EvaluationPeriods: 1,
        TreatMissingData: 'notBreaching',
      });
    }
  });

  it('alerts on application harvest detection through the existing SNS topic', () => {
    expect(alarm('harvest-detected').Properties).toMatchObject({
      Namespace: 'MuseRecipes/Prod',
      MetricName: 'HarvestDetected',
      Period: 300,
      Threshold: 1,
      AlarmActions: [{ Ref: topicId }],
    });
    expect(
      Object.values(resourcesOf(main, 'AWS::Logs::MetricFilter')).some(
        (r) => r.Properties.FilterPattern === '{ $.message.event = "harvest_detected" }',
      ),
    ).toBe(true);
  });

  it('1. API 5xx: more than 5 in 5 minutes', () => {
    expect(alarm('api-5xx').Properties).toMatchObject({
      Namespace: 'AWS/ApiGateway',
      MetricName: '5xx',
      Dimensions: [{ Name: 'ApiId', Value: { Ref: idOf('AWS::ApiGatewayV2::Api') } }],
      Statistic: 'Sum',
      Period: 300,
      ComparisonOperator: 'GreaterThanThreshold',
      Threshold: 5,
    });
  });

  it('2a. MCP errors: any ERROR log line in 5 minutes', () => {
    const filter = Object.values(resourcesOf(main, 'AWS::Logs::MetricFilter')).find(
      (r) => r.Properties.FilterPattern === '{ $.level = "ERROR" }',
    )!.Properties;
    const mcpLogGroup = (
      resourcesOf(main, 'AWS::Lambda::Function')[mcpFunctionId ?? '']?.Properties.LoggingConfig as {
        LogGroup: unknown;
      }
    ).LogGroup;
    expect(filter).toEqual({
      LogGroupName: mcpLogGroup,
      FilterPattern: '{ $.level = "ERROR" }',
      MetricTransformations: [
        { MetricNamespace: 'MuseRecipes/Prod', MetricName: 'McpErrorLogLines', MetricValue: '1' },
      ],
    });
    expect(alarm('mcp-error-logs').Properties).toMatchObject({
      Namespace: 'MuseRecipes/Prod',
      MetricName: 'McpErrorLogLines',
      Statistic: 'Sum',
      Period: 300,
      ComparisonOperator: 'GreaterThanOrEqualToThreshold',
      Threshold: 1,
    });
  });

  it('2b. MCP latency: p95 above 5 s over 15 minutes', () => {
    expect(alarm('mcp-latency').Properties).toMatchObject({
      Namespace: 'AWS/Lambda',
      MetricName: 'Duration',
      Dimensions: [{ Name: 'FunctionName', Value: { Ref: mcpFunctionId } }],
      ExtendedStatistic: 'p95',
      Period: 900,
      ComparisonOperator: 'GreaterThanThreshold',
      Threshold: 5000,
    });
  });

  it('3. Lambda throttles: any, on either of our functions and no one else’s', () => {
    const a = alarm('lambda-throttles');
    expect(a.Properties).toMatchObject({
      ComparisonOperator: 'GreaterThanThreshold',
      Threshold: 0,
    });
    expect(inputs(a)).toEqual(
      [
        apiFunctionId,
        mcpFunctionId,
        authFunctionId,
        Object.entries(resourcesOf(main, 'AWS::Lambda::Function')).find(
          ([, f]) => f.Properties.FunctionName === 'muse-recipes-prod-account-purge',
        )?.[0],
        Object.entries(resourcesOf(main, 'AWS::Lambda::Function')).find(
          ([, f]) => f.Properties.FunctionName === 'muse-recipes-prod-thumbnails',
        )?.[0],
        Object.entries(resourcesOf(main, 'AWS::Lambda::Function')).find(
          ([, f]) => f.Properties.FunctionName === 'muse-recipes-prod-moderation',
        )?.[0],
      ].map((id) => ({
        namespace: 'AWS/Lambda',
        metric: 'Throttles',
        dimensions: { FunctionName: { Ref: id } },
      })),
    );
    // Every Lambda in the stack is covered.
    expect(inputs(a)).toHaveLength(Object.keys(resourcesOf(main, 'AWS::Lambda::Function')).length);
  });

  it('4. DynamoDB throttles: any read or write, on the table or any of its indexes', () => {
    const a = alarm('dynamodb-throttles');
    expect(a.Properties).toMatchObject({
      ComparisonOperator: 'GreaterThanThreshold',
      Threshold: 0,
    });
    const table = { TableName: { Ref: tableId } };
    expect(inputs(a)).toEqual(
      [
        table,
        ...['GSI1', 'GSI2', 'GSI3'].map((GlobalSecondaryIndexName) => ({
          GlobalSecondaryIndexName,
          ...table,
        })),
      ].flatMap((dimensions) => [
        { namespace: 'AWS/DynamoDB', metric: 'ReadThrottleEvents', dimensions },
        { namespace: 'AWS/DynamoDB', metric: 'WriteThrottleEvents', dimensions },
      ]),
    );
  });

  it('adds the inputs of an expression alarm up, counting a missing one as zero', () => {
    for (const name of ['lambda-throttles', 'dynamodb-throttles']) {
      const all = queries(alarm(name));
      const expression = all.filter((q) => q.Expression);
      const metricIds = all.filter((q) => q.MetricStat).map((q) => q.Id);
      expect(expression).toHaveLength(1);
      expect(expression[0]).toMatchObject({
        Expression: `SUM([${metricIds.map((id) => `FILL(${id}, 0)`).join(', ')}])`,
        ReturnData: true,
      });
      for (const q of all.filter((q) => q.MetricStat)) {
        expect(q).toMatchObject({ ReturnData: false, MetricStat: { Stat: 'Sum', Period: 300 } });
      }
    }
  });

  describe('topic', () => {
    interface Statement {
      Sid: string;
      Effect: string;
      Principal: unknown;
      Action: string;
      Condition: unknown;
    }
    const statements = (
      only(main, 'AWS::SNS::TopicPolicy').Properties.PolicyDocument as { Statement: Statement[] }
    ).Statement;

    it('refuses plain HTTP', () => {
      expect(statements).toContainEqual(
        expect.objectContaining({
          Effect: 'Deny',
          Action: 'sns:Publish',
          Condition: { Bool: { 'aws:SecureTransport': 'false' } },
        }),
      );
    });

    it('lets CloudWatch publish, for this project’s alarms in this account and region only', () => {
      expect(statements.filter((s) => s.Effect === 'Allow')).toEqual([
        expect.objectContaining({
          Sid: 'AllowProjectAlarms',
          Principal: { Service: 'cloudwatch.amazonaws.com' },
          Action: 'sns:Publish',
          Condition: {
            ArnLike: {
              'aws:SourceArn': {
                'Fn::Join': [
                  '',
                  [
                    'arn:aws:cloudwatch:us-west-1:',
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

    it('has no subscriber unless an alert email is supplied', () => {
      main.resourceCountIs('AWS::SNS::Subscription', 0);
    });
  });
});
