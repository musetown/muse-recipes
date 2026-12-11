import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { resourcesOf, synthesize } from './app';
import { findings } from '../../scripts/secrets-scan';
import { settings } from '../../scripts/deploy-settings';
const { main, global } = synthesize();
describe('M7 launch boundaries', () => {
  it('can import deployment settings in GitHub CI without invoking AWS or writing the environment', () => {
    expect(() =>
      execFileSync(
        process.execPath,
        [
          '--import',
          'tsx',
          '--input-type=module',
          '-e',
          "await import('../scripts/deploy-settings.ts')",
        ],
        {
          env: { ...process.env, GITHUB_ENV: '/nonexistent/m7-test-environment', PATH: '' },
          stdio: 'pipe',
        },
      ),
    ).not.toThrow();
  });
  it('has exactly seven alarms and includes thumbnails in project-only throttle coverage', () => {
    expect(
      Object.keys(resourcesOf(main, 'AWS::CloudWatch::Alarm')).length +
        Object.keys(resourcesOf(global, 'AWS::CloudWatch::Alarm')).length,
    ).toBe(7);
    const functions = resourcesOf(main, 'AWS::Lambda::Function');
    const [id, worker] = Object.entries(functions).find(
      ([, f]) => f.Properties.FunctionName === 'muse-recipes-prod-thumbnails',
    )!;
    expect(worker.Properties).toMatchObject({
      Runtime: 'nodejs22.x',
      Architectures: ['arm64'],
      MemorySize: 512,
      Timeout: 120,
    });
    const throttle = Object.values(resourcesOf(main, 'AWS::CloudWatch::Alarm')).find(
      (a) => a.Properties.AlarmName === 'muse-recipes-prod-lambda-throttles',
    );
    expect(JSON.stringify(throttle)).toContain(id);
    const bucket = Object.values(resourcesOf(main, 'AWS::S3::Bucket')).find(
      (b) => b.Properties.BucketName === 'muse-recipes-assets-prod',
    )!;
    expect(JSON.stringify(bucket.Properties.NotificationConfiguration)).toContain(
      'assets/templates/',
    );
    const policies = Object.values(resourcesOf(main, 'AWS::IAM::Policy')).filter((p) =>
      JSON.stringify(p.Properties.Roles).includes('Thumbnails'),
    );
    expect(JSON.stringify(policies)).not.toContain('drafts/');
    expect(JSON.stringify(policies)).toContain('/thumbs/*-400.webp');
    expect(JSON.stringify(policies)).toContain('/assets/thumbs/icon-256.webp');
    expect(JSON.stringify(policies)).toContain('/assets/thumbs/cover-*.webp');
    expect(JSON.stringify(policies)).not.toContain('/assets/cover.png');
    expect(JSON.stringify(worker)).not.toMatch(/SSM|signing-key|google-client-secret/);
  });
  it('uses exact main-branch GitHub trust and scoped deployment permissions without bootstrap role assumption', () => {
    const role = Object.values(resourcesOf(main, 'AWS::IAM::Role')).find(
      (r) => r.Properties.RoleName === 'muse-recipes-prod-github-deploy',
    )!;
    expect(JSON.stringify(role)).toContain(
      'repo:musetown@366251900/muse-recipes@1487732744:ref:refs/heads/main',
    );
    expect(JSON.stringify(role)).not.toContain('repo:musetown/muse-recipes:ref:refs/heads/main');
    expect(JSON.stringify(role)).not.toContain('StringLike');
    expect(JSON.stringify(role)).toContain('sts.amazonaws.com');
    const policy = Object.values(resourcesOf(main, 'AWS::IAM::Policy')).find((p) =>
      JSON.stringify(p.Properties.Roles).includes('GithubDeploy'),
    )!;
    const raw = JSON.stringify(policy);
    expect(raw).not.toMatch(/sts:AssumeRole|iam:\*|s3:\*|cloudformation:\*|"Resource":"\*"/);
    for (const name of ['MuseRecipesProd/', 'MuseRecipesProdCert/', 'MuseRecipesProdGlobal/'])
      expect(raw).toContain(name);
    expect(raw).toContain('iam:PassedToService');
    expect(raw).not.toContain('assets-prod');
  });
  it('guards workflow deployment, validates first, builds before deploying and never uses --all', () => {
    const workflow = readFileSync(
      new URL('../../.github/workflows/deploy.yml', import.meta.url),
      'utf8',
    );
    expect(workflow).toContain('branches: [main]');
    expect(workflow).toContain('needs: validate');
    expect(workflow.match(/github.event_name == 'push'/g)).toHaveLength(2);
    expect(workflow).not.toContain('pull_request');
    expect(workflow).not.toContain('--all');
    expect(workflow.indexOf('run: npm run build')).toBeLessThan(workflow.indexOf('npx cdk deploy'));
    expect(workflow.indexOf('MuseRecipesProdCert --')).toBeLessThan(
      workflow.indexOf('MuseRecipesProd --'),
    );
    expect(workflow.indexOf('MuseRecipesProd --')).toBeLessThan(
      workflow.indexOf('MuseRecipesProdGlobal --'),
    );
    expect(workflow).toContain('--method direct');
    expect(workflow).toContain('scripts/public-smoke.ts');
    expect(workflow).toContain('vars.OHHANA_HOSTED_ZONE_ID');
    expect(workflow).toContain('MuseRecipesProdCert:OhhanaHostedZoneId=$OHHANA_HOSTED_ZONE_ID');
    expect(workflow).toContain('MUSE_CATALOG_ORIGIN: https://ohhana.ai');
    expect(workflow.indexOf('scripts/backfill-short-ids.ts')).toBeLessThan(
      workflow.indexOf('Build site with canonical short URLs'),
    );
  });
  it('preserves deployed settings and fails closed if alarm recipients are missing', () => {
    const sub = {
      Type: 'AWS::SNS::Subscription',
      Properties: { Protocol: 'email', Endpoint: 'alerts@example.test' },
    };
    const mcp = {
      Type: 'AWS::Lambda::Function',
      Properties: { FunctionName: 'muse-recipes-prod-mcp' },
    };
    expect(settings([sub, mcp], [sub])).toMatchObject({
      MCP_CONCURRENCY: 'null',
      COST_TAG_ACTIVE: 'false',
    });
    expect(() => settings([mcp], [])).toThrow();
  });
  it('detects credential families and only exempts exact documented fixtures', () => {
    expect(findings('anything.ts', `const signingKey = '${'s'.repeat(30)}'`)).toHaveLength(1);
    expect(findings('anything', 'AKIA' + 'A'.repeat(16))).toHaveLength(1);
    expect(findings('anything', 'ghp_' + 'a'.repeat(36))).toHaveLength(1);
    expect(
      findings(
        'api/test/support/products.ts',
        ['signingKey', '=', "'test-only-signing-key-for-m5-not-a-secret'"].join(' '),
      ),
    ).toEqual([]);
    expect(
      findings(
        'runtime.ts',
        ['signingKey', '=', "'test-only-signing-key-for-m5-not-a-secret'"].join(' '),
      ),
    ).toHaveLength(1);
  });
});
