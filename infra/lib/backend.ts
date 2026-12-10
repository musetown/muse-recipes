import { fileURLToPath } from 'node:url';
import {
  Duration,
  RemovalPolicy,
  aws_apigatewayv2 as apigwv2,
  aws_apigatewayv2_integrations as integrations,
  aws_lambda as lambda,
  aws_lambda_nodejs as nodejs,
  aws_logs as logs,
} from 'aws-cdk-lib';
import { Construct } from 'constructs';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

export interface BackendProps {
  /**
   * Reserved concurrency for the MCP Lambda (DESIGN.md §3.8 asks for 10). It
   * caps cost and blast radius, but AWS refuses it unless the account keeps 100
   * unreserved, so an account with a low concurrency quota must pass none.
   */
  readonly mcpReservedConcurrency?: number;
}

/**
 * The compute behind `/api/*` and `/mcp` (DESIGN.md §3.1, §3.8): two Lambdas,
 * Node.js 22 on ARM64, 512 MB, 30 s, no VPC. The API one sits behind an HTTP
 * API, the MCP one behind a Function URL.
 *
 * M5 adds authenticated uploads, account/review operations and live marketplace HTML.
 */
export class Backend extends Construct {
  readonly apiFunction: lambda.Function;
  readonly mcpFunction: lambda.Function;
  readonly httpApi: apigwv2.HttpApi;
  readonly stage: apigwv2.HttpStage;
  readonly mcpUrl: lambda.FunctionUrl;

  constructor(scope: Construct, id: string, props: BackendProps = {}) {
    super(scope, id);

    this.apiFunction = nodeFunction(this, 'Api', {
      functionName: 'muse-recipes-prod-api',
      description: 'Marketplace pages, catalog, accounts and human review',
      entry: 'api/src/handlers/templates.ts',
      productResources: true,
    });

    this.mcpFunction = nodeFunction(this, 'Mcp', {
      functionName: 'muse-recipes-prod-mcp',
      description: 'MCP 2025-06-18 catalog and private contribution tools',
      entry: 'mcp/src/entry.ts',
      productResources: true,
      reservedConcurrentExecutions: props.mcpReservedConcurrency,
    });

    this.httpApi = new apigwv2.HttpApi(this, 'HttpApi', {
      apiName: 'muse-recipes-prod',
      description: 'Muse Recipes REST API. Reached through CloudFront at /api/*.',
      createDefaultStage: false,
    });
    this.stage = this.httpApi.addStage('DefaultStage', {
      stageName: '$default',
      autoDeploy: true,
      throttle: { rateLimit: 100, burstLimit: 200 },
    });
    // CloudFront forwards the path unchanged, so the route carries the /api prefix.
    const integration = new integrations.HttpLambdaIntegration('ApiIntegration', this.apiFunction);
    this.httpApi.addRoutes({ path: '/api/{proxy+}', integration });
    this.httpApi.addRoutes({ path: '/recipe/{proxy+}', integration });
    this.httpApi.addRoutes({ path: '/creator/{proxy+}', integration });
    this.httpApi.addRoutes({ path: '/skill/{proxy+}', integration });
    this.httpApi.addRoutes({ path: '/{username}', integration });
    for (const path of ['/', '/browse', '/index.html', '/skill'])
      this.httpApi.addRoutes({ path, integration });
    // CloudFront falls back here when the site bucket has no such file
    // (edge.ts), so the API can answer with the site's HTML not-found page.
    // $default, not ANY /{proxy+}: a root greedy path conflicts with
    // ANY /{username} (API Gateway 409). Single-segment paths still reach the
    // Lambda through /{username}; deeper unmatched paths through $default.
    new apigwv2.HttpRoute(this, 'DefaultRoute', {
      httpApi: this.httpApi,
      routeKey: apigwv2.HttpRouteKey.DEFAULT,
      integration,
    });

    // A Function URL, not API Gateway, so M3 can stream responses and is not
    // held to API Gateway's 30 s ceiling. It has to be public: CloudFront can
    // sign requests to a Function URL, but then every POST must carry a SHA-256
    // of its body from the client, which MCP clients do not send.
    this.mcpUrl = this.mcpFunction.addFunctionUrl({
      authType: lambda.FunctionUrlAuthType.NONE,
      // Streamable HTTP permits one JSON response; M3 needs no SSE stream.
      invokeMode: lambda.InvokeMode.RESPONSE_STREAM,
    });
  }
}

export interface NodeFunctionProps {
  readonly functionName: string;
  readonly description: string;
  /** Path of the handler module, from the repo root. */
  readonly entry: string;
  readonly reservedConcurrentExecutions?: number;
  readonly environment?: Record<string, string>;
  readonly productResources?: boolean;
  readonly timeoutSeconds?: number;
  readonly thumbnailResources?: boolean;
}

/**
 * A Lambda as every one of ours is (DESIGN.md §3.8, §3.10): Node.js 22, ARM64,
 * 512 MB, 30 s, no VPC, JSON logs at INFO into its own 30-day log group.
 */
export function nodeFunction(
  scope: Construct,
  id: string,
  props: NodeFunctionProps,
): nodejs.NodejsFunction {
  // Created here, not by Lambda on first invoke: a log group Lambda creates
  // never expires, and that is how log bills grow (DESIGN.md §3.10).
  const logGroup = new logs.LogGroup(scope, `${id}Logs`, {
    logGroupName: `/aws/lambda/${props.functionName}`,
    retention: logs.RetentionDays.ONE_MONTH,
    removalPolicy: RemovalPolicy.DESTROY,
  });

  return new nodejs.NodejsFunction(scope, `${id}Function`, {
    functionName: props.functionName,
    description: props.description,
    entry: `${repoRoot}${props.entry}`,
    handler: 'handler',
    projectRoot: repoRoot,
    depsLockFilePath: `${repoRoot}package-lock.json`,
    runtime: lambda.Runtime.NODEJS_22_X,
    architecture: lambda.Architecture.ARM_64,
    memorySize: 512,
    timeout: Duration.seconds(props.timeoutSeconds ?? 30),
    reservedConcurrentExecutions: props.reservedConcurrentExecutions,
    environment: {
      ...props.environment,
      ...(props.productResources ? { TEMPLATE_SPEC_ROOT: '/var/task/template-spec' } : {}),
    },
    logGroup,
    loggingFormat: lambda.LoggingFormat.JSON,
    applicationLogLevelV2: lambda.ApplicationLogLevel.INFO,
    systemLogLevelV2: lambda.SystemLogLevel.INFO,
    bundling: {
      minify: true,
      target: 'node22',
      ...(props.thumbnailResources
        ? {
            externalModules: ['sharp', '@aws-sdk/*'],
            commandHooks: {
              beforeBundling: () => [],
              beforeInstall: () => [],
              afterBundling: (input: string, output: string) => [
                `cp '${input}/infra/thumbnail-runtime/package.json' '${input}/infra/thumbnail-runtime/package-lock.json' '${output}/'`,
                `npm ci --prefix '${output}' --omit=dev --os=linux --cpu=arm64 --libc=glibc --ignore-scripts --no-audit --no-fund`,
              ],
            },
          }
        : {}),
      ...(props.productResources
        ? {
            commandHooks: {
              beforeBundling: () => [],
              beforeInstall: () => [],
              afterBundling: (input: string, output: string) => [
                `mkdir -p '${output}/template-spec/schema' '${output}/template-spec/skill'`,
                `cp '${input}/template-spec/schema/template-1.0.json' '${output}/template-spec/schema/'`,
                `cp -R '${input}/template-spec/skill/.' '${output}/template-spec/skill/'`,
              ],
            },
          }
        : {}),
    },
  });
}
