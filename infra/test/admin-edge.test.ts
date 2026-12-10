import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { PATHS, adminOrigin } from '@muse-recipes/auth/config';
import { adminRewriteFunctionCode } from '../lib/admin-edge';
import { ADMIN_DOMAIN_NAME, ADMIN_PAGE, ADMIN_URL, SITE_URL } from '../lib/config';
import { distributionFor, resourcesOf, synthesize } from './app';

const { main } = synthesize();

interface Behaviour {
  PathPattern?: string;
  TargetOriginId: string;
  ViewerProtocolPolicy: string;
  AllowedMethods: string[];
  CachePolicyId: string;
  ResponseHeadersPolicyId: { Ref: string };
  FunctionAssociations?: unknown[];
}
const config = distributionFor(main, ADMIN_DOMAIN_NAME).Properties.DistributionConfig as {
  Aliases: string[];
  CacheBehaviors: Behaviour[];
  DefaultCacheBehavior: Behaviour;
  Origins: { Id: string; S3OriginConfig?: unknown; OriginAccessControlId?: unknown }[];
  ViewerCertificate: Record<string, unknown>;
};

type Request = { uri: string; method: string };
type Result = Request | { statusCode: number };
const code = adminRewriteFunctionCode();
// The exact source CloudFront runs, as its runtime does: a script defining a global `handler`.
const handler = runInNewContext(`${code}\nhandler;`) as (event: { request: Request }) => Result;
const rewrite = (uri: string, method = 'GET') => handler({ request: { uri, method } });

describe('admin console edge', () => {
  it('is the origin auth signs the console in at', () => {
    expect(ADMIN_URL).toBe(adminOrigin(SITE_URL));
  });

  it('answers for admin.ohhana.ai only, with its own certificate, over TLS 1.2+', () => {
    expect(config.Aliases).toEqual(['admin.ohhana.ai']);
    expect(config.ViewerCertificate).toMatchObject({
      MinimumProtocolVersion: 'TLSv1.2_2021',
      SslSupportMethod: 'sni-only',
    });
    const main2 = distributionFor(main, 'ohhana.ai').Properties.DistributionConfig as {
      ViewerCertificate: Record<string, unknown>;
      Aliases: string[];
    };
    expect(main2.Aliases).not.toContain('admin.ohhana.ai');
    expect(config.ViewerCertificate.AcmCertificateArn).not.toEqual(
      main2.ViewerCertificate.AcmCertificateArn,
    );
  });

  it('exposes only the admin API, the console session endpoints and private review files', () => {
    expect(config.CacheBehaviors.map((b) => b.PathPattern)).toEqual([
      '/api/admin/*',
      '/api/auth/admin/*',
      PATHS.session,
      PATHS.refresh,
      PATHS.logout,
      '/delivery/*',
    ]);
    for (const behaviour of config.CacheBehaviors) {
      expect(behaviour.ViewerProtocolPolicy).toBe('https-only');
      // AWS's managed CachingDisabled policy.
      expect(behaviour.CachePolicyId).toBe('4135ea2d-6df8-44a3-9df3-4b5a84be39ad');
      expect(behaviour.FunctionAssociations ?? []).toEqual([]);
    }
    for (const path of [PATHS.adminLogin, PATHS.adminCallback])
      expect(path.startsWith('/api/auth/admin/')).toBe(true);
  });

  it('serves the page from the site bucket, read-only, through the shared access control', () => {
    const origin = config.Origins.find((o) => o.Id === config.DefaultCacheBehavior.TargetOriginId);
    expect(origin?.S3OriginConfig).toBeDefined();
    expect(origin?.OriginAccessControlId).toBeDefined();
    expect(config.DefaultCacheBehavior.AllowedMethods).toEqual(['GET', 'HEAD']);
    expect(config.DefaultCacheBehavior.ViewerProtocolPolicy).toBe('redirect-to-https');
  });

  it('keeps the console out of search engines and its URLs out of Referer headers', () => {
    const policies = Object.values(resourcesOf(main, 'AWS::CloudFront::ResponseHeadersPolicy'))
      .map((p) => p.Properties.ResponseHeadersPolicyConfig as Record<string, unknown>)
      .filter((p) => String(p.Name).startsWith('muse-recipes-prod-admin-'));
    expect(policies).toHaveLength(2);
    for (const policy of policies)
      expect(policy).toMatchObject({
        CustomHeadersConfig: {
          Items: [{ Header: 'X-Robots-Tag', Value: 'noindex, nofollow, noarchive' }],
        },
        SecurityHeadersConfig: {
          ReferrerPolicy: { ReferrerPolicy: 'no-referrer' },
          FrameOptions: { FrameOption: 'DENY' },
          ContentSecurityPolicy: {
            ContentSecurityPolicy: expect.stringContaining("default-src 'none'") as unknown,
          },
        },
      });
  });

  it('points admin.ohhana.ai at the distribution, IPv4 and IPv6', () => {
    const records = Object.values(resourcesOf(main, 'AWS::Route53::RecordSet')).filter(
      (r) => r.Properties.Name === 'admin.ohhana.ai.',
    );
    expect(records.map((r) => r.Properties.Type).sort()).toEqual(['A', 'AAAA']);
    for (const record of records)
      expect(record.Properties.HostedZoneId).toEqual(
        Object.values(resourcesOf(main, 'AWS::Route53::RecordSet')).find(
          (r) => r.Properties.Name === 'ohhana.ai.',
        )!.Properties.HostedZoneId,
      );
  });

  describe('rewrite function', () => {
    it('is the code in the synthesized stack', () => {
      const fn = Object.values(resourcesOf(main, 'AWS::CloudFront::Function')).find(
        (r) => r.Properties.Name === 'muse-recipes-prod-admin-rewrite',
      )!;
      expect(fn.Properties.FunctionCode).toBe(code);
    });

    it('serves the one page at every console URL', () => {
      for (const uri of ['/', '/users', '/users/123', '/submissions/a-b/1.0.0', '/index.html'])
        expect(rewrite(uri)).toEqual({ uri: ADMIN_PAGE, method: 'GET' });
    });

    it('lets the hashed files, fonts and icons through unchanged', () => {
      for (const uri of [
        '/static/admin-abc.js',
        '/fonts/instrument-sans-latin.woff2',
        '/brand/mark.svg',
        '/favicon.ico',
        '/favicon.svg',
      ])
        expect(rewrite(uri)).toEqual({ uri, method: 'GET' });
    });

    it('has no API of its own beyond the listed behaviours, and no writes', () => {
      for (const uri of ['/api/templates', '/api', '/api/auth/token', '/mcp', '/delivery'])
        expect(rewrite(uri)).toMatchObject({ statusCode: 404 });
      expect(rewrite('/', 'POST')).toMatchObject({ statusCode: 404 });
    });
  });
});
