import { Duration, RemovalPolicy, type SecretValue, aws_cognito as cognito } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { HOSTED_UI_BASE_URL, HOSTED_UI_DOMAIN_PREFIX, SITE_URL } from './config';

/** User pool groups; the group claim in the ID token gates the review queue (DESIGN.md §3.6). */
export const GROUPS = {
  reviewer: 'Reviews submitted templates: approve, request changes, reject.',
  admin: 'Everything a reviewer can do, plus takedowns and account administration.',
} as const;

/** What the app asks Cognito for, and Cognito asks Google for: name, email, picture. Nothing more. */
const SCOPES = ['openid', 'email', 'profile'] as const;

/**
 * Where the Hosted UI returns after sign-in and sign-out. M2 has no page that
 * handles the authorization code, so this is the home page; M5 moves it to a
 * dedicated callback route when it builds the signed-in site.
 */
export const SIGN_IN_REDIRECT_URL = `${SITE_URL}/`;

/**
 * The redirect URI to register on the Google OAuth client. Google sends the
 * user back to Cognito, never to the site.
 */
export const GOOGLE_REDIRECT_URI = `${HOSTED_UI_BASE_URL}/oauth2/idpresponse`;

export interface AuthProps {
  /** Google OAuth client ID. Not a secret, but supplied at deploy time, not committed. */
  readonly googleClientId: string;
  /** Google OAuth client secret. Lives only in Cognito's IdP configuration. */
  readonly googleClientSecret: SecretValue;
}

/**
 * Cognito user pool with Google as the only way in (DESIGN.md §3.6): no
 * passwords, no self sign-up, no MFA of its own. A user exists once they have
 * signed in with Google.
 */
export class Auth extends Construct {
  readonly userPool: cognito.UserPool;
  readonly client: cognito.UserPoolClient;
  /** Opens Google sign-in through the Hosted UI; lands on `SIGN_IN_REDIRECT_URL` with `?code=`. */
  readonly signInUrl: string;

  constructor(scope: Construct, id: string, props: AuthProps) {
    super(scope, id);

    this.userPool = new cognito.UserPool(this, 'UserPool', {
      userPoolName: 'muse-recipes-prod',
      // Lite: the classic Hosted UI and social sign-in, at the lowest price.
      // CloudFormation would otherwise pick Essentials for a new pool.
      featurePlan: cognito.FeaturePlan.LITE,
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      // Mutable, because Cognito rewrites mapped attributes on every Google sign-in.
      standardAttributes: { email: { required: true, mutable: true } },
      mfa: cognito.Mfa.OFF,
      accountRecovery: cognito.AccountRecovery.NONE,
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const google = new cognito.UserPoolIdentityProviderGoogle(this, 'Google', {
      userPool: this.userPool,
      clientId: props.googleClientId,
      clientSecretValue: props.googleClientSecret,
      scopes: [...SCOPES],
      attributeMapping: {
        email: cognito.ProviderAttribute.GOOGLE_EMAIL,
        emailVerified: cognito.ProviderAttribute.GOOGLE_EMAIL_VERIFIED,
        fullname: cognito.ProviderAttribute.GOOGLE_NAME,
        profilePicture: cognito.ProviderAttribute.GOOGLE_PICTURE,
      },
    });

    this.client = this.userPool.addClient('WebClient', {
      userPoolClientName: 'muse-recipes-web',
      // A public client: the browser and MCP clients cannot keep a secret.
      generateSecret: false,
      supportedIdentityProviders: [cognito.UserPoolClientIdentityProvider.GOOGLE],
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL, cognito.OAuthScope.PROFILE],
        callbackUrls: [SIGN_IN_REDIRECT_URL],
        logoutUrls: [SIGN_IN_REDIRECT_URL],
      },
      idTokenValidity: Duration.hours(1),
      accessTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.days(30),
      enableTokenRevocation: true,
      preventUserExistenceErrors: true,
    });
    // The client names Google as its provider, so Google must exist first.
    this.client.node.addDependency(google);
    // No password, SRP or custom flows: left unset, Cognito would enable two of
    // them. Tokens come from the code grant above and from refreshing.
    (this.client.node.defaultChild as cognito.CfnUserPoolClient).explicitAuthFlows = [
      'ALLOW_REFRESH_TOKEN_AUTH',
    ];

    for (const [groupName, description] of Object.entries(GROUPS)) {
      this.userPool.addGroup(`${groupName}-group`, { groupName, description });
    }

    this.userPool.addDomain('HostedUi', {
      cognitoDomain: { domainPrefix: HOSTED_UI_DOMAIN_PREFIX },
      managedLoginVersion: cognito.ManagedLoginVersion.CLASSIC_HOSTED_UI,
    });

    const query = [
      `client_id=${this.client.userPoolClientId}`,
      'response_type=code',
      `scope=${SCOPES.join('+')}`,
      `redirect_uri=${encodeURIComponent(SIGN_IN_REDIRECT_URL)}`,
      'identity_provider=Google',
    ].join('&');
    this.signInUrl = `${HOSTED_UI_BASE_URL}/oauth2/authorize?${query}`;
  }
}
