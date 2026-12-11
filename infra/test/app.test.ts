import { describe, expect, it } from 'vitest';
import { inventory, resourcesOf, synthesize, type Synthesized } from './app';

const synthesized = synthesize();
const { stacks } = synthesized;

const templates = (s: Synthesized) => [s.certificate, s.main, s.global];

describe('the production app', () => {
  it('is three stacks: certificate and watchers in us-east-1, the rest in us-west-1', () => {
    expect(
      [stacks.certificate, stacks.main, stacks.global].map((s) => [s.stackName, s.region]),
    ).toEqual([
      ['MuseRecipesProdCert', 'us-east-1'],
      ['MuseRecipesProd', 'us-west-1'],
      ['MuseRecipesProdGlobal', 'us-east-1'],
    ]);
  });

  it('deploys them in order: certificate, main, global', () => {
    const dependencies = (stack: (typeof stacks)[keyof typeof stacks]) =>
      stack.dependencies.map((dependency) => dependency.stackName);
    expect(dependencies(stacks.certificate)).toEqual([]);
    expect(dependencies(stacks.main)).toEqual(['MuseRecipesProdCert']);
    expect(dependencies(stacks.global)).toEqual(['MuseRecipesProd']);
  });

  it('tags every stack for cost allocation', () => {
    for (const stack of [stacks.certificate, stacks.main, stacks.global]) {
      expect(stack.tags.tagValues()).toEqual({ project: 'muse-recipes' });
    }
  });

  // Cross-region values travel as Fn::GetStackOutput, which CloudFormation
  // resolves itself. The older mechanism would add custom-resource Lambdas to
  // every stack; this pins the choice made in cdk.json.
  it('passes values between regions without custom resources', () => {
    for (const template of templates(synthesized)) {
      expect(
        Object.keys(inventory(template)).filter((type) => type.startsWith('Custom::')),
      ).toEqual([]);
    }
    expect(inventory(synthesized.certificate)).not.toHaveProperty('AWS::Lambda::Function');
    expect(inventory(synthesized.global)).not.toHaveProperty('AWS::Lambda::Function');
  });

  // DESIGN.md §3.10: a log group Lambda creates for itself never expires.
  it('gives every Lambda its own log group with 30-day retention', () => {
    for (const template of templates(synthesized)) {
      const logGroups = resourcesOf(template, 'AWS::Logs::LogGroup');
      for (const [id, fn] of Object.entries(resourcesOf(template, 'AWS::Lambda::Function'))) {
        const logging = fn.Properties.LoggingConfig as { LogGroup?: { Ref?: string } } | undefined;
        const logGroup = logGroups[logging?.LogGroup?.Ref ?? ''];
        expect(logGroup, `${id} has no log group in the template`).toBeDefined();
        expect(logGroup?.Properties.RetentionInDays, id).toBe(30);
      }
      for (const [id, logGroup] of Object.entries(logGroups)) {
        expect(logGroup.Properties.RetentionInDays, id).toBe(30);
      }
    }
  });

  it('puts no account ID and no email address in a template', () => {
    for (const template of templates(synthesized)) {
      const text = JSON.stringify(template.toJSON());
      expect(text).not.toMatch(/\b\d{12}\b/);
      expect(text).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
    }
  });

  describe('settings from context', () => {
    const reserved = (context: Record<string, unknown>) =>
      Object.values(resourcesOf(synthesize(context).main, 'AWS::Lambda::Function')).map(
        (fn) => fn.Properties.ReservedConcurrentExecutions,
      );

    it('reserves concurrency 10 for the MCP Lambda by default, as cdk.json says', () => {
      expect(reserved({}).sort()).toEqual([
        10,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
      ]);
    });

    it('reserves none when the setting is null', () => {
      expect(reserved({ 'muse-recipes:mcpReservedConcurrency': null })).toEqual([
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
      ]);
    });

    it('accepts the setting as a -c string and rejects nonsense', () => {
      expect(reserved({ 'muse-recipes:mcpReservedConcurrency': '25' }).sort()).toEqual([
        25,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
      ]);
      for (const bad of ['ten', 0, -1, 2.5]) {
        expect(() => synthesize({ 'muse-recipes:mcpReservedConcurrency': bad })).toThrow(
          /positive whole number or null/,
        );
      }
    });

    it('treats an empty alert email as none', () => {
      expect(inventory(synthesize({ alertEmail: '' }).main)).toEqual(inventory(synthesized.main));
    });
  });
});
