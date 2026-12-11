import { describe, expect, it } from 'vitest';
import { distributionFor, resourcesOf, synthesize } from './app';

const { main } = synthesize();

interface Behaviour {
  PathPattern?: string;
  TargetOriginId: string;
  ViewerProtocolPolicy: string;
  AllowedMethods: string[];
  CachePolicyId: string;
  OriginRequestPolicyId?: string;
  ResponseHeadersPolicyId: { Ref: string };
  FunctionAssociations: { EventType: string; FunctionARN: unknown }[];
}
interface Origin {
  Id: string;
  DomainName: unknown;
  OriginAccessControlId?: unknown;
  S3OriginConfig?: unknown;
  CustomOriginConfig?: Record<string, unknown>;
}
interface DistributionConfig {
  Aliases: string[];
  CacheBehaviors: Behaviour[];
  DefaultCacheBehavior: Behaviour;
  Origins: Origin[];
  [key: string]: unknown;
}

const config = distributionFor(main, 'ohhana.ai').Properties
  .DistributionConfig as DistributionConfig;
const behaviours = [...config.CacheBehaviors, config.DefaultCacheBehavior];
const behaviour = (pattern: string | undefined): Behaviour => {
  const found = behaviours.find((b) => b.PathPattern === pattern);
  if (!found) throw new Error(`No behaviour for ${String(pattern)}`);
  return found;
};
interface OriginGroup {
  Id: string;
  FailoverCriteria: { StatusCodes: { Items: number[]; Quantity: number } };
  Members: { Items: { OriginId: string }[]; Quantity: number };
}
const originGroups = (config.OriginGroups as { Items: OriginGroup[] } | undefined)?.Items ?? [];
// A behaviour that targets an origin group reads from the group's primary origin.
const originOf = (b: Behaviour): Origin => {
  const group = originGroups.find((g) => g.Id === b.TargetOriginId);
  const id = group ? group.Members.Items[0]!.OriginId : b.TargetOriginId;
  const found = config.Origins.find((o) => o.Id === id);
  if (!found) throw new Error(`No origin ${id}`);
  return found;
};
const cfFunction = (name: string): string => {
  const found = Object.entries(resourcesOf(main, 'AWS::CloudFront::Function')).find(
    ([, r]) => r.Properties.Name === name,
  );
  if (!found) throw new Error(`No CloudFront function ${name}`);
  return found[0];
};
const logicalId = (type: string, where: (properties: Record<string, unknown>) => boolean) =>
  Object.entries(resourcesOf(main, type)).find(([, r]) => where(r.Properties))?.[0];

// AWS-managed policy IDs, the same in every account.
const CACHING_OPTIMIZED = '658327ea-f89d-4fab-a63d-7e88639e58f6';
const CACHING_DISABLED = '4135ea2d-6df8-44a3-9df3-4b5a84be39ad';
const ALL_VIEWER_EXCEPT_HOST_HEADER = 'b689b0a8-53d0-40ab-baf2-68738e2966ac';

const headersPolicy = (name: string) => {
  const found = Object.entries(resourcesOf(main, 'AWS::CloudFront::ResponseHeadersPolicy')).find(
    ([, r]) => (r.Properties.ResponseHeadersPolicyConfig as { Name: string }).Name === name,
  );
  if (!found) throw new Error(`No response headers policy ${name}`);
  return {
    id: found[0],
    security: (
      found[1].Properties.ResponseHeadersPolicyConfig as {
        SecurityHeadersConfig: Record<string, Record<string, unknown>>;
      }
    ).SecurityHeadersConfig,
  };
};
const site = headersPolicy('muse-recipes-prod-site');
const locked = headersPolicy('muse-recipes-prod-locked');
const mcp = headersPolicy('muse-recipes-prod-mcp');

// DESIGN.md §3.4.
describe('Edge', () => {
  describe('distribution', () => {
    it('serves the apex and www over TLS 1.2+ with the us-east-1 certificate', () => {
      expect(config.Aliases).toEqual([
        'ohhana.ai',
        'www.ohhana.ai',
        'muse-recipes.com',
        'www.muse-recipes.com',
      ]);
      expect(config.ViewerCertificate).toEqual({
        AcmCertificateArn: {
          'Fn::GetStackOutput': expect.objectContaining({
            StackName: 'MuseRecipesProdCert',
            Region: 'us-east-1',
          }) as unknown,
        },
        MinimumProtocolVersion: 'TLSv1.2_2021',
        SslSupportMethod: 'sni-only',
      });
    });

    it('is US/EU price class, HTTP/2 and 3, IPv6, with dynamic marketplace pages', () => {
      expect(config).toMatchObject({
        Enabled: true,
        PriceClass: 'PriceClass_100',
        HttpVersion: 'http2and3',
        IPV6Enabled: true,
      });
    });

    it('has no custom error pages, which would also rewrite API errors', () => {
      expect(config).not.toHaveProperty('CustomErrorResponses');
    });

    it('routes MCP, API, OAuth metadata, assets and the site', () => {
      expect(config.CacheBehaviors.map((b) => b.PathPattern)).toEqual([
        '/mcp',
        '/delivery/*',
        '/assets/templates/*/assets/screenshots/thumbs/*-640.webp',
        '/assets/templates/*/assets/screenshots/thumbs/*-1080.webp',
        '/assets/templates/*/assets/thumbs/cover-*.webp',
        '/assets/templates/*/assets/screenshots/thumbs/*-400.webp',
        '/assets/templates/*/assets/thumbs/icon-256.webp',
        '/api/*',
        '/',
        '/browse',
        '/index.html',
        '/browse/',
        '/skill',
        '/skill/*',
        '/@*',
        '/creator/*',
        '/s/*',
        '/.well-known/oauth-*',
        '/assets/*',
      ]);
      expect(config.DefaultCacheBehavior).not.toHaveProperty('PathPattern');
      expect(new Set(behaviours.map((b) => b.TargetOriginId)).size).toBe(4);
    });
  });

  it('sends original asset paths and signed delivery to uncached code, never S3', () => {
    for (const path of ['/assets/*', '/delivery/*']) {
      const b = behaviour(path);
      expect(b.CachePolicyId).toBe(CACHING_DISABLED);
      expect(originOf(b).DomainName).toEqual(originOf(behaviour('/mcp')).DomainName);
      expect(b.OriginRequestPolicyId).toBe(ALL_VIEWER_EXCEPT_HOST_HEADER);
    }
  });

  describe('/mcp', () => {
    const b = behaviour('/mcp');

    it('goes to the MCP Function URL and waits up to 60 s', () => {
      const urlId = Object.keys(resourcesOf(main, 'AWS::Lambda::Url'))[0];
      expect(JSON.stringify(originOf(b).DomainName)).toContain(`"${urlId}"`);
      expect(originOf(b).CustomOriginConfig).toMatchObject({
        OriginProtocolPolicy: 'https-only',
        OriginReadTimeout: 60,
      });
    });

    it('is never cached and forwards the whole request, Authorization included', () => {
      expect(b).toMatchObject({
        CachePolicyId: CACHING_DISABLED,
        OriginRequestPolicyId: ALL_VIEWER_EXCEPT_HOST_HEADER,
        ViewerProtocolPolicy: 'https-only',
      });
      expect(b.AllowedMethods).toContain('POST');
    });
  });

  describe.each(['/api/*', '/.well-known/oauth-*'])('%s', (pattern) => {
    const b = behaviour(pattern);

    it('goes to the HTTP API in us-west-1', () => {
      const apiId = Object.keys(resourcesOf(main, 'AWS::ApiGatewayV2::Api'))[0];
      expect(originOf(b).DomainName).toEqual({
        'Fn::Join': ['', [{ Ref: apiId }, '.execute-api.us-west-1.', { Ref: 'AWS::URLSuffix' }]],
      });
      expect(originOf(b).CustomOriginConfig).toMatchObject({ OriginProtocolPolicy: 'https-only' });
    });

    it('is never cached and forwards the whole request, Authorization included', () => {
      expect(b).toMatchObject({
        CachePolicyId: CACHING_DISABLED,
        OriginRequestPolicyId: ALL_VIEWER_EXCEPT_HOST_HEADER,
        ViewerProtocolPolicy: 'https-only',
      });
      expect(b.AllowedMethods).toEqual(
        expect.arrayContaining(['GET', 'HEAD', 'OPTIONS', 'PUT', 'PATCH', 'POST', 'DELETE']),
      );
    });
  });

  describe.each([
    ['/assets/templates/*/assets/screenshots/thumbs/*-400.webp', 'muse-recipes-assets-prod'],
    ['/assets/templates/*/assets/thumbs/icon-256.webp', 'muse-recipes-assets-prod'],
    [undefined, 'muse-recipes-site-prod'],
  ])('%s', (pattern, bucketName) => {
    const b = behaviour(pattern);

    it(`reads ${bucketName} through the origin access control`, () => {
      const bucketId = logicalId('AWS::S3::Bucket', (p) => p.BucketName === bucketName);
      const accessControlId = Object.keys(
        resourcesOf(main, 'AWS::CloudFront::OriginAccessControl'),
      )[0];
      expect(originOf(b)).toMatchObject({
        DomainName: { 'Fn::GetAtt': [bucketId, 'RegionalDomainName'] },
        OriginAccessControlId: { 'Fn::GetAtt': [accessControlId, 'Id'] },
        S3OriginConfig: { OriginAccessIdentity: '' },
      });
    });

    if (pattern === undefined)
      it('falls back to the HTTP API on 404, for the HTML not-found page', () => {
        const group = originGroups.find((g) => g.Id === b.TargetOriginId);
        expect(group?.FailoverCriteria.StatusCodes.Items).toEqual([404]);
        const fallback = config.Origins.find((o) => o.Id === group?.Members.Items[1]?.OriginId);
        expect(JSON.stringify(fallback?.DomainName)).toContain('execute-api');
        expect(fallback?.CustomOriginConfig).toMatchObject({ OriginProtocolPolicy: 'https-only' });
      });

    it('is read-only, cached and compressed, and redirects HTTP to HTTPS', () => {
      expect(b).toMatchObject({
        AllowedMethods: ['GET', 'HEAD'],
        CachePolicyId: CACHING_OPTIMIZED,
        Compress: true,
        ViewerProtocolPolicy: 'redirect-to-https',
      });
      expect(b).not.toHaveProperty('OriginRequestPolicyId');
    });
  });

  describe('www redirect', () => {
    it('runs on every behaviour, before the request reaches an origin', () => {
      const functionId = cfFunction('muse-recipes-prod-www-redirect');
      for (const b of behaviours) {
        expect(b.FunctionAssociations[0]).toEqual({
          EventType: 'viewer-request',
          FunctionARN: { 'Fn::GetAtt': [functionId, 'FunctionARN'] },
        });
        if (b.PathPattern !== '/mcp') expect(b.FunctionAssociations).toHaveLength(1);
      }
    });

    it('is published on the 2.0 runtime', () => {
      expect(
        resourcesOf(main, 'AWS::CloudFront::Function')[cfFunction('muse-recipes-prod-www-redirect')]
          ?.Properties,
      ).toMatchObject({
        Name: 'muse-recipes-prod-www-redirect',
        AutoPublish: true,
        FunctionConfig: { Runtime: 'cloudfront-js-2.0' },
      });
    });
  });

  describe('response headers', () => {
    it('adds OAuth discovery on every Function URL route, preserving page/API/thumbnail policies', () => {
      expect(behaviour(undefined).ResponseHeadersPolicyId).toEqual({ Ref: site.id });
      for (const pattern of ['/mcp', '/delivery/*', '/assets/*'])
        expect(behaviour(pattern).ResponseHeadersPolicyId).toEqual({ Ref: mcp.id });
      for (const pattern of [
        '/api/*',
        '/.well-known/oauth-*',
        '/assets/templates/*/assets/screenshots/thumbs/*-640.webp',
        '/assets/templates/*/assets/screenshots/thumbs/*-1080.webp',
        '/assets/templates/*/assets/thumbs/cover-*.webp',
        '/assets/templates/*/assets/screenshots/thumbs/*-400.webp',
        '/assets/templates/*/assets/thumbs/icon-256.webp',
      ]) {
        expect(behaviour(pattern).ResponseHeadersPolicyId).toEqual({ Ref: locked.id });
      }
    });

    it('sets HSTS, nosniff, no framing and a referrer policy on all policies', () => {
      for (const { security } of [site, locked, mcp]) {
        expect(security).toMatchObject({
          StrictTransportSecurity: {
            AccessControlMaxAgeSec: 365 * 24 * 60 * 60,
            IncludeSubdomains: true,
            Override: true,
          },
          ContentTypeOptions: { Override: true },
          FrameOptions: { FrameOption: 'DENY', Override: true },
          ReferrerPolicy: { ReferrerPolicy: 'strict-origin-when-cross-origin', Override: true },
        });
      }
    });

    it('limits pages to same-origin resources and forbids framing, inline script and plugins', () => {
      const csp = String(site.security.ContentSecurityPolicy?.ContentSecurityPolicy);
      const directives = Object.fromEntries(
        csp.split('; ').map((directive): [string, string] => {
          const [name = '', ...values] = directive.split(' ');
          return [name, values.join(' ')];
        }),
      );
      expect(directives).toEqual({
        'default-src': "'none'",
        'script-src': "'self'",
        'style-src': "'self'",
        'img-src': "'self' data: https://muse-recipes-assets-prod.s3.us-west-1.amazonaws.com",
        'font-src': "'self'",
        'connect-src': "'self' https://muse-recipes-assets-prod.s3.us-west-1.amazonaws.com",
        'manifest-src': "'self'",
        'base-uri': "'none'",
        'form-action': "'none'",
        'frame-ancestors': "'none'",
      });
      expect(csp).not.toContain('unsafe');
    });

    it('lets API, MCP and asset responses load nothing at all', () => {
      expect(locked.security.ContentSecurityPolicy).toEqual({
        ContentSecurityPolicy: "default-src 'none'; frame-ancestors 'none'",
        Override: true,
      });
    });
  });

  describe('DNS', () => {
    // The admin console's two records are in admin-edge.test.ts.
    const records = Object.values(resourcesOf(main, 'AWS::Route53::RecordSet'))
      .map((r) => r.Properties)
      .filter((r) => r.Name !== 'admin.ohhana.ai.');

    it('points the apex and www at the distribution, IPv4 and IPv6', () => {
      expect(records.map((r) => `${String(r.Name)} ${String(r.Type)}`).sort()).toEqual([
        'muse-recipes.com. A',
        'muse-recipes.com. AAAA',
        'ohhana.ai. A',
        'ohhana.ai. AAAA',
        'www.muse-recipes.com. A',
        'www.muse-recipes.com. AAAA',
        'www.ohhana.ai. A',
        'www.ohhana.ai. AAAA',
      ]);
      const distributionId = Object.entries(
        resourcesOf(main, 'AWS::CloudFront::Distribution'),
      ).find(([, d]) => d.Properties === distributionFor(main, 'ohhana.ai').Properties)![0];
      for (const record of records) {
        expect(record.AliasTarget).toMatchObject({
          DNSName: { 'Fn::GetAtt': [distributionId, 'DomainName'] },
        });
      }
    });

    it('writes them into the existing zone, whose ID comes from the certificate stack', () => {
      for (const record of records) {
        expect(record.HostedZoneId).toEqual({
          'Fn::GetStackOutput': expect.objectContaining({
            StackName: 'MuseRecipesProdCert',
            Region: 'us-east-1',
            OutputName: String(record.Name).endsWith('ohhana.ai.')
              ? (expect.stringContaining('OhhanaHostedZoneId') as unknown)
              : 'PublishOutputRefHostedZoneId964D0677',
          }) as unknown,
        });
      }
      main.resourceCountIs('AWS::Route53::HostedZone', 0);
    });
  });
});
