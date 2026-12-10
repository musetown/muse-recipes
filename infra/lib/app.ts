import { DefaultStackSynthesizer, type App, type Environment } from 'aws-cdk-lib';
import { CertificateStack } from './certificate-stack';
import { CONTEXT, DOMAIN_NAME, GLOBAL_REGION, PRIMARY_REGION, STACK_NAMES } from './config';
import { GlobalStack } from './global-stack';
import { MuseRecipesProdStack } from './muse-recipes-prod-stack';

export interface MuseRecipesStacks {
  readonly certificate: CertificateStack;
  readonly main: MuseRecipesProdStack;
  readonly global: GlobalStack;
}

/**
 * Defines the three stacks that are production, in dependency order:
 *
 * 1. `MuseRecipesProdCert` (us-east-1): the certificate.
 * 2. `MuseRecipesProd` (us-west-1): everything else.
 * 3. `MuseRecipesProdGlobal` (us-east-1): what watches CloudFront and cost.
 *
 * AWS forces the split: CloudFront takes its certificate from us-east-1 and
 * reports its metrics there, while the product lives in us-west-1. The stacks
 * pass values across regions through CDK's cross-region references, so
 * deploy each stack individually in this order; never use `cdk deploy --all`.
 *
 * Settings come from CDK context: committed defaults in `cdk.json`, the alert
 * email from `-c alertEmail=<address>`.
 */
export function defineStacks(app: App): MuseRecipesStacks {
  // The account comes from the caller's credentials, or stays unresolved for a
  // credential-less synth in CI. It is never written down in this repo.
  const env = (region: string): Environment => ({
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region,
  });
  const alertEmail = optionalString(app.node.tryGetContext(CONTEXT.alertEmail));

  const synthesizer = () =>
    new DefaultStackSynthesizer({
      deployRoleArn: '',
      fileAssetPublishingRoleArn: '',
      lookupRoleArn: '',
      useLookupRoleForStackOperations: false,
      bucketPrefix: 'muse-recipes/',
    });
  const certificate = new CertificateStack(app, STACK_NAMES.certificate, {
    description: `Muse Recipes production: TLS certificate for ${DOMAIN_NAME}`,
    env: env(GLOBAL_REGION),
    crossRegionReferences: true,
    synthesizer: synthesizer(),
  });

  const main = new MuseRecipesProdStack(app, STACK_NAMES.main, {
    description: `Muse Recipes production (${DOMAIN_NAME})`,
    env: env(PRIMARY_REGION),
    crossRegionReferences: true,
    synthesizer: synthesizer(),
    certificate: certificate.certificate,
    adminCertificate: certificate.adminCertificate,
    hostedZone: certificate.hostedZone,
    legacyHostedZone: certificate.legacyHostedZone,
    alertEmail,
    mcpReservedConcurrency: optionalCount(
      CONTEXT.mcpReservedConcurrency,
      app.node.tryGetContext(CONTEXT.mcpReservedConcurrency),
    ),
  });

  const global = new GlobalStack(app, STACK_NAMES.global, {
    description: 'Muse Recipes production: CloudFront alarm and cost anomaly alerts',
    env: env(GLOBAL_REGION),
    crossRegionReferences: true,
    synthesizer: synthesizer(),
    distribution: main.distribution,
    alertEmail,
    costAllocationTagActive: flag(app.node.tryGetContext(CONTEXT.costAllocationTagActive)),
  });

  return { certificate, main, global };
}

// Context set in cdk.json keeps its JSON type; context passed with -c is always a string.

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function flag(value: unknown): boolean {
  return value === true || value === 'true';
}

function optionalCount(key: string, value: unknown): number | undefined {
  if (value === undefined || value === null || value === '' || value === 'null') {
    return undefined;
  }
  const count = typeof value === 'string' ? Number(value) : value;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) {
    throw new Error(
      `Context "${key}" must be a positive whole number or null, got ${JSON.stringify(value)}`,
    );
  }
  return count;
}
