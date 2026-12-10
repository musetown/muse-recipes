import { describe, expect, it } from 'vitest';
import { only, resourcesOf, synthesize, type Resource } from './app';

const { main } = synthesize();

const functions = resourcesOf(main, 'AWS::Lambda::Function');
const fn = (name: string): [string, Resource] => {
  const found = Object.entries(functions).find(([, f]) => f.Properties.FunctionName === name);
  if (!found) throw new Error(`No function named ${name}`);
  return found;
};
const [apiId, api] = fn('muse-recipes-prod-api');
const [mcpId, mcp] = fn('muse-recipes-prod-mcp');

// DESIGN.md §3.1, §3.8.
describe('Backend', () => {
  it('runs both Lambdas on Node.js 22, ARM64, 512 MB, 30 s, outside any VPC', () => {
    for (const f of [api, mcp]) {
      expect(f.Properties).toMatchObject({
        Runtime: 'nodejs22.x',
        Architectures: ['arm64'],
        MemorySize: 512,
        Timeout: 30,
        Handler: 'index.handler',
      });
      expect(f.Properties).not.toHaveProperty('VpcConfig');
    }
  });

  it('logs JSON at INFO into log groups that are named after the functions', () => {
    const logGroups = resourcesOf(main, 'AWS::Logs::LogGroup');
    for (const f of [api, mcp]) {
      const logging = f.Properties.LoggingConfig as { LogGroup: { Ref: string } };
      expect(logging).toMatchObject({ LogFormat: 'JSON', ApplicationLogLevel: 'INFO' });
      expect(logGroups[logging.LogGroup.Ref]?.Properties).toEqual({
        LogGroupName: `/aws/lambda/${String(f.Properties.FunctionName)}`,
        RetentionInDays: 30,
      });
    }
  });

  it('caps the MCP Lambda at 10 concurrent executions and leaves the API one uncapped', () => {
    expect(mcp.Properties.ReservedConcurrentExecutions).toBe(10);
    expect(api.Properties).not.toHaveProperty('ReservedConcurrentExecutions');
  });

  describe('HTTP API', () => {
    it('sends every method under /api/ to the API Lambda', () => {
      expect(only(main, 'AWS::ApiGatewayV2::Api').Properties).toMatchObject({
        Name: 'muse-recipes-prod',
        ProtocolType: 'HTTP',
      });
      main.hasResourceProperties('AWS::ApiGatewayV2::Route', {
        RouteKey: 'ANY /api/{proxy+}',
        AuthorizationType: 'NONE',
      });
      main.hasResourceProperties('AWS::ApiGatewayV2::Route', {
        RouteKey: 'ANY /creator/{proxy+}',
        AuthorizationType: 'NONE',
      });
      for (const path of ['/skill', '/skill/{proxy+}', '/{username}'])
        main.hasResourceProperties('AWS::ApiGatewayV2::Route', {
          RouteKey: `ANY ${path}`,
          AuthorizationType: 'NONE',
        });
      // The catch-all for CloudFront's 404 fallback. ANY /{proxy+} at the root
      // conflicts with ANY /{username} in API Gateway (409), so it is $default.
      main.hasResourceProperties('AWS::ApiGatewayV2::Route', {
        RouteKey: '$default',
        AuthorizationType: 'NONE',
      });
      const routeKeys = Object.values(resourcesOf(main, 'AWS::ApiGatewayV2::Route')).map(
        (r) => r.Properties.RouteKey,
      );
      expect(routeKeys).not.toContain('ANY /{proxy+}');
      main.hasResourceProperties('AWS::ApiGatewayV2::Integration', {
        IntegrationType: 'AWS_PROXY',
        IntegrationUri: { 'Fn::GetAtt': [apiId, 'Arn'] },
        PayloadFormatVersion: '2.0',
      });
    });

    it('throttles at 100 requests a second, burst 200', () => {
      expect(only(main, 'AWS::ApiGatewayV2::Stage').Properties).toMatchObject({
        StageName: '$default',
        AutoDeploy: true,
        DefaultRouteSettings: { ThrottlingRateLimit: 100, ThrottlingBurstLimit: 200 },
      });
    });
  });

  describe('MCP Function URL', () => {
    it('streams protected downloads without the buffered payload ceiling', () => {
      expect(only(main, 'AWS::Lambda::Url').Properties).toEqual({
        AuthType: 'NONE',
        InvokeMode: 'RESPONSE_STREAM',
        TargetFunctionArn: { 'Fn::GetAtt': [mcpId, 'Arn'] },
      });
    });

    it('may be invoked by anyone, but only as a Function URL', () => {
      const permissions = Object.values(resourcesOf(main, 'AWS::Lambda::Permission'))
        .map((p) => p.Properties)
        .filter((p) => (p.FunctionName as { 'Fn::GetAtt': string[] })['Fn::GetAtt'][0] === mcpId);
      expect(permissions).toHaveLength(2);
      expect(permissions).toContainEqual(
        expect.objectContaining({
          Action: 'lambda:InvokeFunctionUrl',
          Principal: '*',
          FunctionUrlAuthType: 'NONE',
        }),
      );
      expect(permissions).toContainEqual(
        expect.objectContaining({
          Action: 'lambda:InvokeFunction',
          Principal: '*',
          InvokedViaFunctionUrl: true,
        }),
      );
    });
  });

  it('lets only API Gateway invoke the API Lambda', () => {
    const permissions = Object.values(resourcesOf(main, 'AWS::Lambda::Permission'))
      .map((p) => p.Properties)
      .filter((p) => (p.FunctionName as { 'Fn::GetAtt': string[] })['Fn::GetAtt'][0] === apiId);
    expect(permissions).toHaveLength(10);
    for (const permission of permissions)
      expect(permission).toEqual(
        expect.objectContaining({
          Action: 'lambda:InvokeFunction',
          Principal: 'apigateway.amazonaws.com',
        }),
      );
  });
});
