import { Annotations, Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { MuseRecipesProdStack } from '../lib/muse-recipes-prod-stack';
import { testApp } from './app';

function build(alertEmail?: string): MuseRecipesProdStack {
  return new MuseRecipesProdStack(testApp(), 'MuseRecipesProd', {
    env: { region: 'us-west-1' },
    alertEmail,
  });
}

/** Resource types in the template, ignoring CDK's own version-reporting resource. */
function resourceTypes(stack: MuseRecipesProdStack): string[] {
  const resources = Template.fromStack(stack).toJSON().Resources as
    Record<string, { Type: string }> | undefined;
  return Object.values(resources ?? {})
    .map((resource) => resource.Type)
    .filter((type) => type !== 'AWS::CDK::Metadata');
}

describe('MuseRecipesProdStack', () => {
  it('is pinned to us-west-1 and tagged for cost allocation', () => {
    const stack = build();
    expect(stack.region).toBe('us-west-1');
    expect(stack.tags.tagValues()).toEqual({ project: 'muse-recipes' });
  });

  it('defines no resources by default (M0) and warns that budget alerts are missing', () => {
    const stack = build();
    expect(resourceTypes(stack)).toEqual([]);
    Annotations.fromStack(stack).hasWarning('*', Match.stringLikeRegexp('alertEmail'));
  });

  it('adds only the budget when an alert email is supplied', () => {
    const stack = build('alerts@example.com');
    expect(resourceTypes(stack)).toEqual(['AWS::Budgets::Budget']);
    Annotations.fromStack(stack).hasNoWarning('*', Match.anyValue());
  });
});
