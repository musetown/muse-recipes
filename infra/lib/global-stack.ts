import {
  Annotations,
  Duration,
  Stack,
  type StackProps,
  type aws_cloudfront as cloudfront,
  aws_cloudwatch as cloudwatch,
  aws_cloudwatch_actions as actions,
} from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { ALARM_NAME_PREFIX, alarmTopic } from './alarms';
import { CONTEXT, PROJECT_TAG } from './config';
import { CostAnomalyAlerts } from './cost-anomaly-alerts';

export interface GlobalStackProps extends StackProps {
  /** The distribution to watch. It is defined in the main stack, in another region. */
  readonly distribution: cloudfront.IDistribution;
  /** Receives the alarm and anomaly emails. Without it nothing here notifies anyone. */
  readonly alertEmail?: string;
  /**
   * Whether the project tag is an active cost allocation tag in Billing. The
   * cost anomaly monitor is only added once it is.
   */
  readonly costAllocationTagActive?: boolean;
}

/**
 * What watches the global services, which report in us-east-1 only: the
 * CloudFront alarm (no. 5 of DESIGN.md §3.10) with its own SNS topic, and the
 * cost anomaly monitor. Deployed last, because it needs the distribution.
 */
export class GlobalStack extends Stack {
  constructor(scope: Construct, id: string, props: GlobalStackProps) {
    super(scope, id, { ...props, tags: { ...props.tags, [PROJECT_TAG.key]: PROJECT_TAG.value } });

    const topic = alarmTopic(this, 'AlarmTopic', {
      topicName: 'muse-recipes-prod-global-alarms',
      email: props.alertEmail,
    });

    // 5. CloudFront 5xx rate above 1% over 15 minutes.
    new cloudwatch.Alarm(this, 'CloudFront5xx', {
      alarmName: `${ALARM_NAME_PREFIX}cloudfront-5xx`,
      alarmDescription: 'More than 1% of CloudFront responses had a 5xx status over 15 minutes.',
      metric: new cloudwatch.Metric({
        namespace: 'AWS/CloudFront',
        metricName: '5xxErrorRate',
        dimensionsMap: { DistributionId: props.distribution.distributionId, Region: 'Global' },
        statistic: 'Average',
        period: Duration.minutes(15),
      }),
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    }).addAlarmAction(new actions.SnsAction(topic));

    if (!props.costAllocationTagActive) {
      Annotations.of(this).addInfo(
        `No cost anomaly monitor yet: it watches the ${PROJECT_TAG.key}=${PROJECT_TAG.value} tag, ` +
          `which must first be activated as a cost allocation tag in Billing. ` +
          `Then set "${CONTEXT.costAllocationTagActive}": true in cdk.json.`,
      );
    } else if (props.alertEmail) {
      new CostAnomalyAlerts(this, 'CostAnomalyAlerts', {
        email: props.alertEmail,
        costAllocationTag: PROJECT_TAG,
      });
    }
  }
}
