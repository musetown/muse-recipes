import type { CostAllocationTag } from './budget-alerts';

/** Tags every resource the stacks create; the budget and the cost anomaly monitor filter on it. */
export const PROJECT_TAG: CostAllocationTag = { key: 'project', value: 'muse-recipes' };

/** The one canonical domain (DESIGN.md §3.4). `www` only redirects to it. */
export const DOMAIN_NAME = 'ohhana.ai';
export const WWW_DOMAIN_NAME = `www.${DOMAIN_NAME}`;
export const SITE_URL = `https://${DOMAIN_NAME}`;
/**
 * The admin console: its own host, distribution and certificate. Must equal
 * `adminOrigin(SITE_URL)` in `auth/src/config.ts`; a test holds the two together.
 */
export const ADMIN_DOMAIN_NAME = `admin.${DOMAIN_NAME}`;
export const ADMIN_URL = `https://${ADMIN_DOMAIN_NAME}`;
/** The console's one page in the site bucket; every console URL serves it. */
export const ADMIN_PAGE = '/admin-console.html';
/** Retained aliases and DNS records keep existing links working after cutover. */
export const LEGACY_DOMAIN_NAME = 'muse-recipes.com';
export const REDIRECT_DOMAIN_NAMES = [
  WWW_DOMAIN_NAME,
  LEGACY_DOMAIN_NAME,
  `www.${LEGACY_DOMAIN_NAME}`,
];

/** Everything regional lives here (DESIGN.md §3.4) ... */
export const PRIMARY_REGION = 'us-west-1';
/**
 * ... except what AWS only accepts in us-east-1: the CloudFront certificate,
 * alarms on CloudFront metrics, and the cost anomaly monitor.
 */
export const GLOBAL_REGION = 'us-east-1';

/** Physical names fixed by DESIGN.md §3.5 and §3.7. */
export const TABLE_NAME = 'muse-recipes-prod';
export const SITE_BUCKET_NAME = 'muse-recipes-site-prod';
export const ASSETS_BUCKET_NAME = 'muse-recipes-assets-prod';

/**
 * The only part of the assets bucket CloudFront may read. The key equals the
 * URL path, so `/assets/x.webp` is the object `assets/x.webp`; `drafts/` and
 * everything else in the bucket cannot be reached through the distribution.
 */
export const PUBLISHED_ASSETS_PREFIX = 'assets';

/** Stack names, as `cdk deploy` and CloudFormation know them. */
export const STACK_NAMES = {
  certificate: 'MuseRecipesProdCert',
  main: 'MuseRecipesProd',
  global: 'MuseRecipesProdGlobal',
} as const;

/** CDK context keys. Committed defaults live in `cdk.json`; `-c key=value` overrides. */
export const CONTEXT = {
  /** Email for alarms, budget and anomaly alerts. Passed with `-c`, never committed. */
  alertEmail: 'alertEmail',
  /**
   * Whether the `project` tag is an active cost allocation tag in Billing. It
   * can only be activated after the first deploy has created a tagged resource.
   */
  costAllocationTagActive: 'muse-recipes:costAllocationTagActive',
  /** Reserved concurrency for the MCP Lambda; `null` reserves none. */
  mcpReservedConcurrency: 'muse-recipes:mcpReservedConcurrency',
} as const;
