import { describe, expect, it } from 'vitest';
import { only, resourcesOf, synthesize } from './app';

const { main } = synthesize();

const userPool = only(main, 'AWS::Cognito::UserPool');
const client = only(main, 'AWS::Cognito::UserPoolClient');
const google = only(main, 'AWS::Cognito::UserPoolIdentityProvider');

// DESIGN.md §3.6.
describe('Auth', () => {
  describe('user pool', () => {
    it('is on the Lite plan, protected from deletion, and survives stack deletion', () => {
      expect(userPool.Properties).toMatchObject({
        UserPoolName: 'muse-recipes-prod',
        UserPoolTier: 'LITE',
        DeletionProtection: 'ACTIVE',
      });
      expect(userPool.DeletionPolicy).toBe('Retain');
    });

    it('has no way in of its own: no self sign-up, no self-service recovery, no MFA', () => {
      expect(userPool.Properties).toMatchObject({
        AdminCreateUserConfig: { AllowAdminCreateUserOnly: true },
        AccountRecoverySetting: { RecoveryMechanisms: [{ Name: 'admin_only', Priority: 1 }] },
        MfaConfiguration: 'OFF',
      });
    });

    it('keeps email mutable, so repeat Google sign-ins can refresh it', () => {
      expect(userPool.Properties.Schema).toEqual([
        { Name: 'email', Required: true, Mutable: true },
      ]);
    });

    it('has the reviewer and admin groups', () => {
      const groups = Object.values(resourcesOf(main, 'AWS::Cognito::UserPoolGroup'));
      expect(groups.map((group) => group.Properties.GroupName).sort()).toEqual([
        'admin',
        'reviewer',
      ]);
    });

    it('serves the classic Hosted UI on the muse-recipes prefix domain', () => {
      expect(only(main, 'AWS::Cognito::UserPoolDomain').Properties).toMatchObject({
        Domain: 'muse-recipes',
        ManagedLoginVersion: 1,
      });
    });
  });

  describe('Google identity provider', () => {
    it('takes its client ID and secret from the stack parameters, never from code', () => {
      expect(google.Properties).toMatchObject({
        ProviderName: 'Google',
        ProviderType: 'Google',
        ProviderDetails: {
          client_id: { Ref: 'GoogleClientId' },
          client_secret: { Ref: 'GoogleClientSecret' },
        },
      });
    });

    it('asks Google for name, email and picture, and nothing more', () => {
      expect(google.Properties.ProviderDetails).toMatchObject({
        authorize_scopes: 'openid email profile',
      });
      expect(google.Properties.AttributeMapping).toEqual({
        email: 'email',
        email_verified: 'email_verified',
        name: 'name',
        picture: 'picture',
      });
    });
  });

  describe('app client', () => {
    it('signs in through Google only', () => {
      expect(client.Properties.SupportedIdentityProviders).toEqual(['Google']);
      expect(client.DependsOn).toEqual(
        Object.keys(resourcesOf(main, 'AWS::Cognito::UserPoolIdentityProvider')),
      );
    });

    it('is a public client using the authorization code grant, with no password flows', () => {
      expect(client.Properties).toMatchObject({
        GenerateSecret: false,
        AllowedOAuthFlowsUserPoolClient: true,
        AllowedOAuthFlows: ['code'],
        AllowedOAuthScopes: ['openid', 'email', 'profile'],
        ExplicitAuthFlows: ['ALLOW_REFRESH_TOKEN_AUTH'],
      });
    });

    it('returns only to the site', () => {
      expect(client.Properties).toMatchObject({
        CallbackURLs: ['https://muse-recipes.com/'],
        LogoutURLs: ['https://muse-recipes.com/'],
      });
    });

    it('issues ID and access tokens for 1 hour and refresh tokens for 30 days, revocable', () => {
      expect(client.Properties).toMatchObject({
        IdTokenValidity: 60,
        AccessTokenValidity: 60,
        RefreshTokenValidity: 30 * 24 * 60,
        TokenValidityUnits: { IdToken: 'minutes', AccessToken: 'minutes', RefreshToken: 'minutes' },
        EnableTokenRevocation: true,
      });
    });
  });

  it('outputs a sign-in URL that goes straight to Google and back to the site', () => {
    const signInUrl = main.findOutputs('SignInUrl').SignInUrl as {
      Value: { 'Fn::Join': [string, unknown[]] };
    };
    const [prefix, clientId, suffix] = signInUrl.Value['Fn::Join'][1];
    expect(prefix).toBe(
      'https://muse-recipes.auth.us-west-1.amazoncognito.com/oauth2/authorize?client_id=',
    );
    expect(clientId).toEqual({
      Ref: Object.keys(resourcesOf(main, 'AWS::Cognito::UserPoolClient'))[0],
    });
    expect(suffix).toBe(
      '&response_type=code&scope=openid+email+profile' +
        '&redirect_uri=https%3A%2F%2Fmuse-recipes.com%2F&identity_provider=Google',
    );
  });
});
