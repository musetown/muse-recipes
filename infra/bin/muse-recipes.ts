import { App } from 'aws-cdk-lib';
import { MuseRecipesProdStack } from '../lib/muse-recipes-prod-stack';

const app = new App();

// `cdk synth -c alertEmail=you@example.com` — never commit the address.
const alertEmail: unknown = app.node.tryGetContext('alertEmail');

new MuseRecipesProdStack(app, 'MuseRecipesProd', {
  description: 'Muse Recipes production (muse-recipes.com)',
  // The account comes from the caller's credentials (or stays unresolved for a
  // credential-less synth in CI); the region is fixed — DESIGN.md §3.4.
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: 'us-west-1' },
  alertEmail: typeof alertEmail === 'string' && alertEmail !== '' ? alertEmail : undefined,
});
