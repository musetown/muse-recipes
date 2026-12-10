import {
  Duration,
  type aws_apigatewayv2 as apigwv2,
  aws_cloudwatch as cloudwatch,
  aws_cloudwatch_actions as actions,
  type aws_dynamodb as dynamodb,
  aws_iam as iam,
  type aws_lambda as lambda,
  aws_logs as logs,
  aws_sns as sns,
  aws_sns_subscriptions as subscriptions,
  Stack,
} from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { GLOBAL_SECONDARY_INDEXES } from './database';

/** Every alarm name starts with this; the topics accept alarms by that name only. */
export const ALARM_NAME_PREFIX = 'muse-recipes-prod-';

/**
 * An SNS topic that emails `email` when an alarm fires. An alarm can only
 * notify a topic in its own region, so each region with alarms has one. AWS
 * sends a confirmation link first; nothing arrives until it is clicked.
 */
export function alarmTopic(
  scope: Construct,
  id: string,
  props: { readonly topicName: string; readonly email?: string },
): sns.Topic {
  const topic = new sns.Topic(scope, id, {
    topicName: props.topicName,
    displayName: 'Muse Recipes alarms',
    enforceSSL: true,
  });
  // The topic has a policy of its own (the TLS rule above), which replaces the
  // default one that lets the account's alarms publish. So say it explicitly.
  const { account, partition, region } = Stack.of(scope);
  topic.addToResourcePolicy(
    new iam.PolicyStatement({
      sid: 'AllowProjectAlarms',
      principals: [new iam.ServicePrincipal('cloudwatch.amazonaws.com')],
      actions: ['sns:Publish'],
      resources: [topic.topicArn],
      conditions: {
        ArnLike: {
          'aws:SourceArn': `arn:${partition}:cloudwatch:${region}:${account}:alarm:${ALARM_NAME_PREFIX}*`,
        },
      },
    }),
  );
  if (props.email) {
    topic.addSubscription(new subscriptions.EmailSubscription(props.email));
  }
  return topic;
}

const FIVE_MINUTES = Duration.minutes(5);
const FIFTEEN_MINUTES = Duration.minutes(15);

export interface AlarmsProps {
  readonly httpApi: apigwv2.HttpApi;
  readonly mcpFunction: lambda.Function;
  /** Every Lambda in the stack; the throttle alarm watches them all. */
  readonly functions: readonly lambda.Function[];
  readonly table: dynamodb.Table;
  /** Receives the alarm emails. Without it the alarms exist but notify no one. */
  readonly alertEmail?: string;
}

/**
 * The alarms of DESIGN.md §3.10 that watch regional services, numbered as
 * there. No. 2 has two triggers with different windows, so it is two alarms.
 * No. 5 (CloudFront) lives in the us-east-1 stack, where CloudFront reports.
 *
 * Each alarm treats missing data as healthy: at this traffic most periods have
 * no requests at all.
 */
export class Alarms extends Construct {
  readonly topic: sns.Topic;

  constructor(scope: Construct, id: string, props: AlarmsProps) {
    super(scope, id);

    this.topic = alarmTopic(this, 'Topic', {
      topicName: 'muse-recipes-prod-alarms',
      email: props.alertEmail,
    });

    // 1. API 5xx: more than 5 errors in 5 minutes.
    this.alarm('Api5xx', {
      alarmName: `${ALARM_NAME_PREFIX}api-5xx`,
      alarmDescription: 'More than 5 API responses with a 5xx status in 5 minutes.',
      metric: props.httpApi.metricServerError({ statistic: 'Sum', period: FIVE_MINUTES }),
      threshold: 5,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
    });

    // 2a. MCP errors: any ERROR log line in 5 minutes. The Lambda logs JSON, so
    // this matches the handler's own errors and the runtime's (crash, timeout).
    const errorLines = new logs.MetricFilter(this, 'McpErrorLines', {
      logGroup: props.mcpFunction.logGroup,
      filterPattern: logs.FilterPattern.stringValue('$.level', '=', 'ERROR'),
      metricNamespace: 'MuseRecipes/Prod',
      metricName: 'McpErrorLogLines',
      metricValue: '1',
    });
    this.alarm('McpErrorLogs', {
      alarmName: `${ALARM_NAME_PREFIX}mcp-error-logs`,
      alarmDescription: 'The MCP Lambda logged at least one ERROR line in 5 minutes.',
      metric: errorLines.metric({ statistic: 'Sum', period: FIVE_MINUTES }),
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    });

    // 2b. MCP latency: p95 above 5 s over 15 minutes.
    this.alarm('McpLatency', {
      alarmName: `${ALARM_NAME_PREFIX}mcp-latency`,
      alarmDescription: 'MCP Lambda p95 duration above 5 seconds over 15 minutes.',
      metric: props.mcpFunction.metricDuration({ statistic: 'p95', period: FIFTEEN_MINUTES }),
      threshold: Duration.seconds(5).toMilliseconds(),
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
    });

    const harvestMetrics = props.functions.map(
      (fn, i) =>
        new logs.MetricFilter(this, `Harvest${i}`, {
          logGroup: fn.logGroup,
          filterPattern: logs.FilterPattern.stringValue('$.message.event', '=', 'harvest_detected'),
          metricNamespace: 'MuseRecipes/Prod',
          metricName: 'HarvestDetected',
          metricValue: '1',
        }),
    );
    this.alarm('HarvestDetected', {
      alarmName: `${ALARM_NAME_PREFIX}harvest-detected`,
      alarmDescription:
        'Distinct-template probing or high bundle volume exceeded an hourly limit. Investigate hashed actor and pattern in application logs.',
      metric: harvestMetrics[0]!.metric({ statistic: 'Sum', period: FIVE_MINUTES }),
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    });

    // 3. Lambda throttles: any throttled invocation of any of our functions.
    // Per function, because the account-wide metric would count VibeSplit's.
    this.alarm('LambdaThrottles', {
      alarmName: `${ALARM_NAME_PREFIX}lambda-throttles`,
      alarmDescription: 'A Muse Recipes Lambda invocation was throttled.',
      metric: sum(
        'Lambda throttles',
        props.functions.map((fn) => fn.metricThrottles({ statistic: 'Sum', period: FIVE_MINUTES })),
      ),
      threshold: 0,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
    });

    // 4. DynamoDB throttles: any throttled read or write on the table or a GSI.
    const throttleEvents = (indexName?: string) =>
      ['ReadThrottleEvents', 'WriteThrottleEvents'].map(
        (metricName) =>
          new cloudwatch.Metric({
            namespace: 'AWS/DynamoDB',
            metricName,
            dimensionsMap: {
              TableName: props.table.tableName,
              ...(indexName ? { GlobalSecondaryIndexName: indexName } : {}),
            },
            statistic: 'Sum',
            period: FIVE_MINUTES,
          }),
      );
    this.alarm('DynamoDbThrottles', {
      alarmName: `${ALARM_NAME_PREFIX}dynamodb-throttles`,
      alarmDescription: 'DynamoDB throttled a read or write on the table or one of its indexes.',
      metric: sum('DynamoDB throttle events', [
        ...throttleEvents(),
        ...GLOBAL_SECONDARY_INDEXES.flatMap((indexName) => throttleEvents(indexName)),
      ]),
      threshold: 0,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
    });
  }

  private alarm(
    id: string,
    props: Pick<
      cloudwatch.AlarmProps,
      'alarmName' | 'alarmDescription' | 'metric' | 'threshold' | 'comparisonOperator'
    >,
  ): void {
    new cloudwatch.Alarm(this, id, {
      ...props,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    }).addAlarmAction(new actions.SnsAction(this.topic));
  }
}

/** One time series that adds up several; a metric with no data counts as 0. */
function sum(label: string, metrics: readonly cloudwatch.Metric[]): cloudwatch.MathExpression {
  const usingMetrics = Object.fromEntries(metrics.map((metric, i) => [`m${i}`, metric]));
  return new cloudwatch.MathExpression({
    label,
    expression: `SUM([${Object.keys(usingMetrics)
      .map((name) => `FILL(${name}, 0)`)
      .join(', ')}])`,
    usingMetrics,
    period: metrics[0]?.period ?? FIVE_MINUTES,
  });
}
