import { Annotations, Stack, type StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { BudgetAlerts, type CostAllocationTag } from './budget-alerts';

/** Tags every resource in the stack; the budget filters on it. */
export const PROJECT_TAG: CostAllocationTag = { key: 'project', value: 'muse-recipes' };

export interface MuseRecipesProdStackProps extends StackProps {
  /** Email for budget alerts. Without it the stack has no budget. */
  readonly alertEmail?: string;
}

/**
 * The one production stack (DESIGN.md §3.9). M0: no resources by default — the
 * site, API, MCP server, data and auth arrive in M2 onwards.
 */
export class MuseRecipesProdStack extends Stack {
  constructor(scope: Construct, id: string, props: MuseRecipesProdStackProps = {}) {
    super(scope, id, {
      ...props,
      tags: { ...props.tags, [PROJECT_TAG.key]: PROJECT_TAG.value },
    });

    if (props.alertEmail) {
      new BudgetAlerts(this, 'BudgetAlerts', {
        email: props.alertEmail,
        costAllocationTag: PROJECT_TAG,
      });
    } else {
      Annotations.of(this).addWarningV2(
        'muse-recipes:no-budget-alerts',
        'No alertEmail context: the $10/$20 budget alerts are not in this template. ' +
          'Pass -c alertEmail=<address> on any real deploy.',
      );
    }
  }
}
