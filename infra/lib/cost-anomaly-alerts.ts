import { aws_ce as ce } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import type { CostAllocationTag } from './budget-alerts';

export interface CostAnomalyAlertsProps {
  /** Receives the anomaly emails. Supplied at deploy time, never committed. */
  readonly email: string;
  /** Only cost carrying this tag is watched, for the same reason the budget filters on it. */
  readonly costAllocationTag: CostAllocationTag;
  /** Smallest anomaly, in USD of unexpected spend, worth an email. Default: 5. */
  readonly minimumImpactUsd?: number;
}

/**
 * Cost Anomaly Detection for this project's spend (DESIGN.md §3.10): a monitor
 * on the cost allocation tag, and a daily email listing anomalies whose impact
 * is at least `minimumImpactUsd`. The budget catches slow overspend; this
 * catches a sudden jump before a threshold is reached.
 */
export class CostAnomalyAlerts extends Construct {
  constructor(scope: Construct, id: string, props: CostAnomalyAlertsProps) {
    super(scope, id);

    const { key, value } = props.costAllocationTag;

    const monitor = new ce.CfnAnomalyMonitor(this, 'Monitor', {
      monitorName: `${value}-cost`,
      monitorType: 'CUSTOM',
      monitorSpecification: JSON.stringify({ Tags: { Key: key, Values: [value] } }),
    });

    new ce.CfnAnomalySubscription(this, 'Subscription', {
      subscriptionName: `${value}-cost-anomalies`,
      monitorArnList: [monitor.attrMonitorArn],
      // Email subscribers get a daily or weekly summary; only SNS can be immediate.
      frequency: 'DAILY',
      subscribers: [{ type: 'EMAIL', address: props.email }],
      thresholdExpression: JSON.stringify({
        Dimensions: {
          Key: 'ANOMALY_TOTAL_IMPACT_ABSOLUTE',
          MatchOptions: ['GREATER_THAN_OR_EQUAL'],
          Values: [String(props.minimumImpactUsd ?? 5)],
        },
      }),
    });
  }
}
