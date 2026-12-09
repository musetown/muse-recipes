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
 * M2 ships placeholder handlers and gives the roles no data access: neither
 * function touches the table or the buckets yet. M3 grants what its handlers use.
 */
export class Backend extends Construct {
  readonly apiFunction: lambda.Function;
  readonly mcpFunction: lambda.Function;
  readonly httpApi: apigwv2.HttpApi;
  readonly mcpUrl: lambda.FunctionUrl;

  constructor(scope: Construct, id: string, props: BackendProps = {}) {
    super(scope, id);

    this.apiFunction = this.function('Api', {
      functionName: 'muse-recipes-prod-api',
      description: 'REST API behind /api/* (M2 placeholder)',
      entry: 'api/src/handlers/placeholder.ts',
    });

    this.mcpFunction = this.function('Mcp', {
      functionName: 'muse-recipes-prod-mcp',
      description: 'MCP server behind /mcp (M2 placeholder)',
      entry: 'mcp/src/placeholder.ts',
      reservedConcurrentExecutions: props.mcpReservedConcurrency,
    });

    this.httpApi = new apigwv2.HttpApi(this, 'HttpApi', {
      apiName: 'muse-recipes-prod',
      description: 'Muse Recipes REST API. Reached through CloudFront at /api/*.',
      createDefaultStage: false,
    });
    this.httpApi.addStage('DefaultStage', {
      stageName: '$default',
      autoDeploy: true,
      throttle: { rateLimit: 100, burstLimit: 200 },
    });
    // CloudFront forwards the path unchanged, so the route carries the /api prefix.
    const integration = new integrations.HttpLambdaIntegration('ApiIntegration', this.apiFunction);
    this.httpApi.addRoutes({ path: '/api/{proxy+}', integration });

    // A Function URL, not API Gateway, so M3 can stream responses and is not
    // held to API Gateway's 30 s ceiling. It has to be public: CloudFront can
    // sign requests to a Function URL, but then every POST must carry a SHA-256
    // of its body from the client, which MCP clients do not send.
    this.mcpUrl = this.mcpFunction.addFunctionUrl({
      authType: lambda.FunctionUrlAuthType.NONE,
      // M3 switches this to RESPONSE_STREAM together with a streaming handler.
      invokeMode: lambda.InvokeMode.BUFFERED,
    });
  }

  private function(
    id: string,
    props: {
      readonly functionName: string;
      readonly description: string;
      /** Path of the handler module, from the repo root. */
      readonly entry: string;
      readonly reservedConcurrentExecutions?: number;
    },
  ): nodejs.NodejsFunction {
    // Created here, not by Lambda on first invoke: a log group Lambda creates
    // never expires, and that is how log bills grow (DESIGN.md §3.10).
    const logGroup = new logs.LogGroup(this, `${id}Logs`, {
      logGroupName: `/aws/lambda/${props.functionName}`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    return new nodejs.NodejsFunction(this, `${id}Function`, {
      functionName: props.functionName,
      description: props.description,
      entry: `${repoRoot}${props.entry}`,
      handler: 'handler',
      projectRoot: repoRoot,
      depsLockFilePath: `${repoRoot}package-lock.json`,
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 512,
      timeout: Duration.seconds(30),
      reservedConcurrentExecutions: props.reservedConcurrentExecutions,
      logGroup,
      loggingFormat: lambda.LoggingFormat.JSON,
      applicationLogLevelV2: lambda.ApplicationLogLevel.INFO,
      systemLogLevelV2: lambda.SystemLogLevel.INFO,
      bundling: { minify: true, target: 'node22' },
    });
  }
}
