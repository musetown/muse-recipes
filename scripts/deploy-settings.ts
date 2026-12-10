import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
type Resource = { Type: string; Properties?: Record<string, unknown> };
function template(name: string, region: string) {
  const response = JSON.parse(
    execFileSync(
      'aws',
      [
        'cloudformation',
        'get-template',
        '--stack-name',
        name,
        '--region',
        region,
        '--output',
        'json',
      ],
      { encoding: 'utf8' },
    ),
  ) as { TemplateBody: string | { Resources: Record<string, Resource> } };
  const body =
    typeof response.TemplateBody === 'string'
      ? (JSON.parse(response.TemplateBody) as { Resources: Record<string, Resource> })
      : response.TemplateBody;
  return Object.values(body.Resources);
}
// Preserve operator settings from deployed templates; do not silently remove
// alarm recipients, anomaly monitoring or change the account's concurrency cap.
export function settings(main: Resource[], global: Resource[]) {
  const email = (resources: Resource[]) =>
    resources.find((r) => r.Type === 'AWS::SNS::Subscription' && r.Properties?.Protocol === 'email')
      ?.Properties?.Endpoint;
  const address = email(main);
  if (
    typeof address !== 'string' ||
    address !== email(global) ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)
  )
    throw new Error('Both regional alarm topics must have the same configured email');
  const mcp = main.find(
    (r) =>
      r.Type === 'AWS::Lambda::Function' && r.Properties?.FunctionName === 'muse-recipes-prod-mcp',
  );
  if (!mcp) throw new Error('No deployed MCP function');
  const concurrency = mcp.Properties?.ReservedConcurrentExecutions;
  if (concurrency !== undefined && (!Number.isInteger(concurrency) || Number(concurrency) < 1))
    throw new Error('Invalid deployed concurrency');
  return {
    ALERT_EMAIL: address,
    MCP_CONCURRENCY: typeof concurrency === 'number' ? String(concurrency) : 'null',
    COST_TAG_ACTIVE: String(global.some((r) => r.Type === 'AWS::CE::AnomalyMonitor')),
    CREATE_GITHUB_PROVIDER: String(main.some((r) => r.Type === 'AWS::IAM::OIDCProvider')),
  };
}
if (process.argv[1]?.endsWith('deploy-settings.ts')) {
  if (!process.env.GITHUB_ENV) throw new Error('GitHub environment required');
  const values = settings(
    template('MuseRecipesProd', 'us-west-1'),
    template('MuseRecipesProdGlobal', 'us-east-1'),
  );
  for (const [key, value] of Object.entries(values))
    appendFileSync(process.env.GITHUB_ENV, `${key}=${value}\n`);
}
