import {
  AUTH_PATH_PREFIX,
  ENV,
  PARAMETERS,
  PATHS,
  REGISTER_THROTTLE,
  TABLE_ACTIONS,
} from '@muse-recipes/auth/config';
import {
  type aws_apigatewayv2 as apigwv2,
  aws_apigatewayv2_integrations as integrations,
  type aws_dynamodb as dynamodb,
  aws_iam as iam,
  type aws_lambda as lambda,
  Stack,
} from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { nodeFunction } from './backend';
import { SITE_URL } from './config';

/** The redirect URI to register on the Google OAuth client. Google sends the browser back to us. */
export const GOOGLE_REDIRECT_URI = `${SITE_URL}${PATHS.googleCallback}`;
/** Opens "Sign in with Google" on the site. */
export const SIGN_IN_URL = `${SITE_URL}${PATHS.login}`;

export interface AuthProps {
  readonly httpApi: apigwv2.HttpApi;
  readonly stage: apigwv2.HttpStage;
  readonly table: dynamodb.ITable;
  /** Google OAuth client ID. Not a secret, but supplied at deploy time, not committed. */
  readonly googleClientId: string;
}

/**
 * Our own auth (DESIGN.md §3.6, decided Dec 9): one Lambda behind the HTTP API
 * at `/api/auth/*` and `/.well-known/oauth-*`. Google is only the identity
 * provider; users, sessions and refresh tokens live in the single table, and
 * the tokens we issue are signed with a key from SSM Parameter Store.
 *
 * The two secrets (signing key, Google client secret) are SSM SecureStrings
 * created by hand before the first sign-in. The function reads them at run
 * time, so no secret is in git, in a template, or in an environment variable.
 */
export class Auth extends Construct {
  readonly function: lambda.Function;

  constructor(scope: Construct, id: string, props: AuthProps) {
    super(scope, id);

    this.function = nodeFunction(this, 'Auth', {
      functionName: 'muse-recipes-prod-auth',
      description: 'Sign-in with Google, sessions, and the OAuth server for MCP clients',
      entry: 'auth/src/handler.ts',
      environment: {
        [ENV.issuer]: SITE_URL,
        [ENV.tableName]: props.table.tableName,
        [ENV.googleClientId]: props.googleClientId,
        [ENV.signingKeyParameter]: PARAMETERS.signingKey,
        [ENV.googleClientSecretParameter]: PARAMETERS.googleClientSecret,
      },
    });

    // Items only, on the one table: no scan, no query, no delete, no index.
    this.function.addToRolePolicy(
      new iam.PolicyStatement({
        actions: [...TABLE_ACTIONS],
        resources: [props.table.tableArn],
      }),
    );
    // The two parameters, by name. SecureStrings under the AWS-managed
    // `aws/ssm` key, whose key policy already lets SSM decrypt for callers in
    // the account, so no KMS permission is needed.
    const { partition, region, account } = Stack.of(this);
    this.function.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: Object.values(PARAMETERS).map(
          (name) => `arn:${partition}:ssm:${region}:${account}:parameter${name}`,
        ),
      }),
    );

    const integration = new integrations.HttpLambdaIntegration('AuthIntegration', this.function);
    // More specific than `/api/{proxy+}`, so API Gateway sends these here.
    props.httpApi.addRoutes({ path: `${AUTH_PATH_PREFIX}/{proxy+}`, integration });
    props.httpApi.addRoutes({ path: '/.well-known/{proxy+}', integration });
    // Its own route, so it can have its own throttle: registration is
    // anonymous and writes an item.
    const registerRoutes = props.httpApi.addRoutes({ path: PATHS.register, integration });
    const stage = props.stage.node.defaultChild as apigwv2.CfnStage;
    stage.routeSettings = {
      [`ANY ${PATHS.register}`]: {
        // RouteSettings is an untyped JSON map: CDK does not PascalCase it.
        ThrottlingRateLimit: REGISTER_THROTTLE.rateLimit,
        ThrottlingBurstLimit: REGISTER_THROTTLE.burstLimit,
      },
    };
    // RouteSettings names routes by literal key, so CloudFormation cannot infer
    // this dependency. API Gateway rejects settings for a route not yet created.
    stage.node.addDependency(...registerRoutes);
  }
}
