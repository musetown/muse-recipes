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
        [ENV.issuer]: 'https://muse-recipes.com',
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

  it('grants auth item reads/writes and two exact secrets; API/MCP catalog reads, rate counters and the signing key', () => {
    const policies = Object.values(resourcesOf(main, 'AWS::IAM::Policy'));
    for (const [, f] of functions) {
      const role = (f.Properties.Role as { 'Fn::GetAtt': string[] })['Fn::GetAtt'][0];
      const policy = policies.find(
        (p) => JSON.stringify(p.Properties.Roles) === JSON.stringify([{ Ref: role }]),
      );
      expect(policy).toBeDefined();
      const statements = (
        policy?.Properties.PolicyDocument as {
          Statement: { Action: string | string[]; Resource: unknown }[];
        }
      ).Statement;
      const isAuth = f === fn;
      expect(statements).toHaveLength(isAuth ? 2 : 4);
      const data = statements.find((s) => JSON.stringify(s.Action).includes('dynamodb:'));
      expect(data?.Action).toEqual(isAuth ? [...TABLE_ACTIONS] : 'dynamodb:GetItem');
      expect(data?.Resource).toEqual({
        'Fn::GetAtt': [Object.keys(resourcesOf(main, 'AWS::DynamoDB::Table'))[0], 'Arn'],
      });
      if (!isAuth) {
        const query = statements.find((s) => s.Action === 'dynamodb:Query');
        expect(JSON.stringify(query?.Resource)).toContain('/index/GSI1');
        const update = statements.find((s) => s.Action === 'dynamodb:UpdateItem');
        expect(update).toMatchObject({
          Resource: data?.Resource,
          Condition: { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['RATE#*'] } },
        });
        expect(JSON.stringify(statements)).not.toMatch(
          /dynamodb:(PutItem|DeleteItem|Scan|BatchWriteItem)/,
        );
      }
      const secret = statements.find((s) => s.Action === 'ssm:GetParameter');
      expect(JSON.stringify(secret?.Resource)).toContain(PARAMETERS.signingKey);
      expect(JSON.stringify(secret?.Resource).includes(PARAMETERS.googleClientSecret)).toBe(isAuth);
      if (isAuth) expect(JSON.stringify(statements)).not.toContain('*');
    }
  });

  it('outputs the same-origin sign-in URL', () => {
    expect(main.findOutputs('SignInUrl').SignInUrl).toMatchObject({
      Value: 'https://muse-recipes.com/api/auth/login',
    });
  });
});
