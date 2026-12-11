import {
  ENV,
  PARAMETERS,
  PATHS,
  REGISTER_THROTTLE,
  TABLE_ACTIONS,
} from '@muse-recipes/auth/config';
import { describe, expect, it } from 'vitest';
import { only, resourcesOf, synthesize } from './app';

const { main } = synthesize();
const functions = Object.entries(resourcesOf(main, 'AWS::Lambda::Function'));
const auth = functions.find(([, f]) => f.Properties.FunctionName === 'muse-recipes-prod-auth');
if (!auth) throw new Error('Auth Lambda missing');
const [authId, fn] = auth;

describe('Google auth infrastructure', () => {
  it('has no managed user directory resources or domains', () => {
    expect(JSON.stringify(main.toJSON())).not.toMatch(/cognito|hostedui|jwks/i);
  });

  it('sets only secret parameter names and the public client ID in the environment', () => {
    expect(fn.Properties.Environment).toEqual({
      Variables: {
        [ENV.issuer]: 'https://ohhana.ai',
        [ENV.googleClientId]: { Ref: 'GoogleClientId' },
        [ENV.tableName]: { Ref: Object.keys(resourcesOf(main, 'AWS::DynamoDB::Table'))[0] },
        [ENV.signingKeyParameter]: PARAMETERS.signingKey,
        [ENV.googleClientSecretParameter]: PARAMETERS.googleClientSecret,
      },
    });
    main.resourceCountIs('AWS::SSM::Parameter', 0);
    main.resourceCountIs('AWS::KMS::Key', 0);
  });

  it('routes auth and metadata to the auth Lambda and throttles registration', () => {
    const integrations = resourcesOf(main, 'AWS::ApiGatewayV2::Integration');
    const entry = Object.entries(integrations).find(
      ([, integration]) =>
        JSON.stringify(integration.Properties.IntegrationUri) ===
        JSON.stringify({ 'Fn::GetAtt': [authId, 'Arn'] }),
    );
    expect(entry).toBeDefined();
    for (const path of ['/api/auth/{proxy+}', '/.well-known/{proxy+}', PATHS.register]) {
      main.hasResourceProperties('AWS::ApiGatewayV2::Route', {
        RouteKey: `ANY ${path}`,
        Target: { 'Fn::Join': ['', ['integrations/', { Ref: entry?.[0] }]] },
      });
    }
    expect(only(main, 'AWS::ApiGatewayV2::Stage').Properties.RouteSettings).toEqual({
      [`ANY ${PATHS.register}`]: {
        ThrottlingRateLimit: REGISTER_THROTTLE.rateLimit,
        ThrottlingBurstLimit: REGISTER_THROTTLE.burstLimit,
      },
    });
  });

  it('creates every route named in stage RouteSettings before the stage', () => {
    const stage = only(main, 'AWS::ApiGatewayV2::Stage');
    const settings = stage.Properties.RouteSettings as Record<string, unknown>;
    const routes = Object.entries(resourcesOf(main, 'AWS::ApiGatewayV2::Route'));
    expect(Object.keys(settings)).toContain(`ANY ${PATHS.register}`);
    for (const routeKey of Object.keys(settings)) {
      const route = routes.find(
        ([, resource]) =>
          resource.Properties.RouteKey === routeKey &&
          JSON.stringify(resource.Properties.ApiId) === JSON.stringify(stage.Properties.ApiId),
      );
      expect(route, `Missing route for ${routeKey}`).toBeDefined();
      expect(stage.DependsOn ?? [], `Stage must wait for ${routeKey}`).toContain(route?.[0]);
    }
  });

  it('scopes product writes, purge and signing-key access to the existing table and bucket prefixes', () => {
    const policies = Object.values(resourcesOf(main, 'AWS::IAM::Policy'));
    for (const [, f] of functions) {
      const role = (f.Properties.Role as { 'Fn::GetAtt': string[] })['Fn::GetAtt'][0];
      const policy = policies.find(
        (p) => JSON.stringify(p.Properties.Roles) === JSON.stringify([{ Ref: role }]),
      );
      expect(policy).toBeDefined();
      const statements = (
        policy!.Properties.PolicyDocument as {
          Statement: { Action: string | string[]; Resource: unknown; Condition?: unknown }[];
        }
      ).Statement;
      const isAuth = f === fn;
      const isPurge = String(f.Properties.FunctionName).endsWith('account-purge');
      const isThumbnail = String(f.Properties.FunctionName).endsWith('thumbnails');
      const isModeration = String(f.Properties.FunctionName).endsWith('prod-moderation');
      const secret = statements.find((s) => s.Action === 'ssm:GetParameter');
      // Only the moderation worker may read the Anthropic key, and nothing else.
      expect(JSON.stringify(statements).includes('anthropic-api-key')).toBe(isModeration);
      if (isPurge || isThumbnail) expect(secret).toBeUndefined();
      else if (isModeration) {
        expect(JSON.stringify(secret?.Resource)).toContain('/ohhana/prod/anthropic-api-key');
        expect(JSON.stringify(secret?.Resource)).toContain(':ssm:us-west-1:');
        expect(JSON.stringify(secret?.Resource)).not.toContain('/muse-recipes/');
        expect(JSON.stringify(statements)).not.toMatch(/s3:PutObject|dynamodb:DeleteItem/);
      } else {
        expect(JSON.stringify(secret?.Resource)).toContain(PARAMETERS.signingKey);
        expect(JSON.stringify(secret?.Resource).includes(PARAMETERS.googleClientSecret)).toBe(
          isAuth,
        );
      }
      expect(JSON.stringify(statements)).not.toMatch(/dynamodb:BatchWriteItem|s3:\*|ssm:\*/);
      // Only the API function may read the whole table, for the admin console's
      // counts and user search; it is a read, on the table alone.
      const isApi = String(f.Properties.FunctionName).endsWith('prod-api');
      const scans = statements.filter((s) => JSON.stringify(s.Action).includes('dynamodb:Scan'));
      expect(scans).toHaveLength(isApi ? 1 : 0);
      for (const scan of scans) {
        expect(scan.Action).toEqual(['dynamodb:GetItem', 'dynamodb:Scan']);
        expect(JSON.stringify(scan.Resource)).not.toContain('/index/');
      }
      for (const statement of statements) expect(statement.Resource).not.toBe('*');
      const writes = statements.find((s) => JSON.stringify(s.Action).includes('dynamodb:PutItem'));
      if (isThumbnail) {
        expect(writes).toBeUndefined();
        expect(JSON.stringify(statements)).not.toMatch(/dynamodb:|ssm:|drafts\//);
        continue;
      }
      expect(writes).toBeDefined();
      if (isAuth) expect(writes?.Action).toEqual([...TABLE_ACTIONS]);
      else {
        expect(JSON.stringify(writes?.Resource)).toContain(
          Object.keys(resourcesOf(main, 'AWS::DynamoDB::Table'))[0],
        );
        expect(JSON.stringify(writes?.Condition)).toContain('dynamodb:LeadingKeys');
        const s3 = statements.filter((s) => JSON.stringify(s.Action).includes('s3:'));
        expect(s3.length).toBeGreaterThan(0);
        expect(JSON.stringify(s3)).not.toContain('s3:ListAllMyBuckets');
        if (!isPurge) expect(JSON.stringify(s3)).not.toContain('s3:DeleteObject');
      }
    }
    main.hasResourceProperties('AWS::Events::Rule', { ScheduleExpression: 'rate(1 hour)' });
    main.hasResourceProperties('AWS::Events::Rule', { ScheduleExpression: 'rate(1 minute)' });
    main.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'muse-recipes-prod-moderation',
      Timeout: 300,
    });
    main.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'muse-recipes-prod-account-purge',
      Timeout: 300,
    });
  });

  it('outputs the same-origin sign-in URL', () => {
    expect(main.findOutputs('SignInUrl').SignInUrl).toMatchObject({
      Value: 'https://ohhana.ai/api/auth/login',
    });
  });
});
