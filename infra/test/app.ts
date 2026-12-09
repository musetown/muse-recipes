import { readFileSync } from 'node:fs';
import { App } from 'aws-cdk-lib';

const cdkJson = JSON.parse(readFileSync(new URL('../cdk.json', import.meta.url), 'utf8')) as {
  context: Record<string, unknown>;
};

/**
 * An App configured like the real one: the feature flags from cdk.json (the CLI
 * applies them on `cdk synth`, a bare `new App()` does not) and version
 * reporting on, so a test template matches what would be deployed.
 */
export function testApp(context: Record<string, unknown> = {}): App {
  return new App({ analyticsReporting: true, context: { ...cdkJson.context, ...context } });
}
