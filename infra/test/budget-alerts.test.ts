import { Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { BudgetAlerts } from '../lib/budget-alerts';
import { testApp } from './app';

const tag = { key: 'project', value: 'muse-recipes' };

function synth(thresholdsUsd?: number[]): Template {
  const stack = new Stack(testApp(), 'Test');
  new BudgetAlerts(stack, 'BudgetAlerts', {
    email: 'alerts@example.com',
    costAllocationTag: tag,
    thresholdsUsd,
  });
  return Template.fromStack(stack);
}

describe('BudgetAlerts', () => {
  it('creates one monthly cost budget scoped to the project tag', () => {
    const template = synth();
    template.resourceCountIs('AWS::Budgets::Budget', 1);
    template.hasResourceProperties('AWS::Budgets::Budget', {
      Budget: {
        BudgetName: 'muse-recipes-monthly-cost',
        BudgetType: 'COST',
        TimeUnit: 'MONTHLY',
        BudgetLimit: { Amount: 20, Unit: 'USD' },
        CostFilters: { TagKeyValue: ['user:project$muse-recipes'] },
      },
    });
  });

  it('emails on actual spend above $10 and above $20', () => {
    const alert = (threshold: number) => ({
      Notification: {
        NotificationType: 'ACTUAL',
        ComparisonOperator: 'GREATER_THAN',
        ThresholdType: 'ABSOLUTE_VALUE',
        Threshold: threshold,
      },
      Subscribers: [{ SubscriptionType: 'EMAIL', Address: 'alerts@example.com' }],
    });
    synth().hasResourceProperties('AWS::Budgets::Budget', {
      NotificationsWithSubscribers: [alert(10), alert(20)],
    });
  });

  it('sets the limit to the highest threshold', () => {
    synth([5, 40, 15]).hasResourceProperties('AWS::Budgets::Budget', {
      Budget: { BudgetLimit: { Amount: 40, Unit: 'USD' } },
    });
  });

  it('rejects threshold lists AWS Budgets cannot hold', () => {
    expect(() => synth([])).toThrow(/between 1 and 5/);
    expect(() => synth([1, 2, 3, 4, 5, 6])).toThrow(/between 1 and 5/);
  });
});
