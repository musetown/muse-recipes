import { readFileSync } from 'node:fs';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { defineStacks, type MuseRecipesStacks } from '../lib/app';

const cdkJson = JSON.parse(readFileSync(new URL('../cdk.json', import.meta.url), 'utf8')) as {
  context: Record<string, unknown>;
};

/**
 * An App configured like the real one: the feature flags and settings from
 * cdk.json (the CLI applies them on `cdk synth`, a bare `new App()` does not)
 * and version reporting on, so a test template matches what would be deployed.
 *
 * The one difference: Lambda code is not bundled. Tests assert on the shape of
 * the infrastructure, and `npm run synth` is what proves the handlers bundle.
 */
export function testApp(context: Record<string, unknown> = {}): App {
  return new App({
    analyticsReporting: true,
    context: { ...cdkJson.context, 'aws:cdk:bundling-stacks': [], ...context },
  });
}

/** A resource as it appears in a synthesized template. */
export interface Resource {
  readonly Type: string;
  readonly Properties: Record<string, unknown>;
  readonly DeletionPolicy?: string;
  readonly UpdateReplacePolicy?: string;
  readonly DependsOn?: string[];
}

export interface Synthesized {
  readonly stacks: MuseRecipesStacks;
  readonly certificate: Template;
  readonly main: Template;
  readonly global: Template;
}

/** The three production stacks, synthesized with `context` on top of cdk.json. */
export function synthesize(context: Record<string, unknown> = {}): Synthesized {
  const stacks = defineStacks(testApp(context));
  return {
    stacks,
    certificate: Template.fromStack(stacks.certificate),
    main: Template.fromStack(stacks.main),
    global: Template.fromStack(stacks.global),
  };
}

/** Every resource of `type` in the template, by logical ID. */
export function resourcesOf(template: Template, type: string): Record<string, Resource> {
  return template.findResources(type) as Record<string, Resource>;
}

/** The only resource of `type` in the template; fails if there is not exactly one. */
export function only(template: Template, type: string): Resource {
  const found = Object.values(resourcesOf(template, type));
  if (found.length !== 1 || !found[0]) {
    throw new Error(`Expected exactly one ${type}, found ${found.length}`);
  }
  return found[0];
}

/** The CloudFront distribution that answers for `alias`. */
export function distributionFor(template: Template, alias: string): Resource {
  const found = Object.values(resourcesOf(template, 'AWS::CloudFront::Distribution')).filter((d) =>
    (d.Properties.DistributionConfig as { Aliases: string[] }).Aliases.includes(alias),
  );
  if (found.length !== 1 || !found[0]) throw new Error(`No single distribution for ${alias}`);
  return found[0];
}

/** How many resources of each type the template has, ignoring CDK's own version-reporting resource. */
export function inventory(template: Template): Record<string, number> {
  const resources = (template.toJSON() as { Resources?: Record<string, Resource> }).Resources;
  const counts: Record<string, number> = {};
  for (const { Type } of Object.values(resources ?? {})) {
    if (Type !== 'AWS::CDK::Metadata') {
      counts[Type] = (counts[Type] ?? 0) + 1;
    }
  }
  return counts;
}
