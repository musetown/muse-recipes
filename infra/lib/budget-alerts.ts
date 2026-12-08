import { aws_budgets as budgets } from 'aws-cdk-lib';
import { Construct } from 'constructs';

export interface CostAllocationTag {
  readonly key: string;
  readonly value: string;
}

export interface BudgetAlertsProps {
  /** Receives the alert emails. Supplied at deploy time, never committed. */
  readonly email: string;
  /**
   * Only cost carrying this tag counts toward the budget. The AWS account is
   * shared with VibeSplit, so an unfiltered budget would measure both projects.
   * The tag must be activated as a cost allocation tag in Billing before the
   * budget sees any spend.
   */
  readonly costAllocationTag: CostAllocationTag;
  /** Actual monthly spend, in USD, at which to alert. Default: [10, 20]. */
  readonly thresholdsUsd?: readonly number[];
}

/** Monthly cost budget that emails when actual spend passes each threshold (DESIGN.md §3.10). */
export class BudgetAlerts extends Construct {
  constructor(scope: Construct, id: string, props: BudgetAlertsProps) {
    super(scope, id);

    const thresholds = props.thresholdsUsd ?? [10, 20];
    if (thresholds.length === 0 || thresholds.length > 5) {
      // AWS Budgets allows at most five notifications per budget.
      throw new Error('BudgetAlerts needs between 1 and 5 thresholds');
    }
    const { key, value } = props.costAllocationTag;

    new budgets.CfnBudget(this, 'MonthlyCost', {
      budget: {
        budgetName: `${value}-monthly-cost`,
        budgetType: 'COST',
        timeUnit: 'MONTHLY',
        budgetLimit: { amount: Math.max(...thresholds), unit: 'USD' },
        // Budgets' tag filter syntax: "user:<key>$<value>".
        costFilters: { TagKeyValue: ['user:' + key + '$' + value] },
      },
      notificationsWithSubscribers: thresholds.map((threshold) => ({
        notification: {
          notificationType: 'ACTUAL',
          comparisonOperator: 'GREATER_THAN',
          thresholdType: 'ABSOLUTE_VALUE',
          threshold,
        },
        subscribers: [{ subscriptionType: 'EMAIL', address: props.email }],
      })),
    });
  }
}
