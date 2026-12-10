import {
  Duration,
  type aws_apigatewayv2 as apigwv2,
  type aws_certificatemanager as acm,
  aws_cloudfront as cloudfront,
  aws_cloudfront_origins as origins,
  aws_iam as iam,
  type aws_lambda as lambda,
  aws_route53 as route53,
  aws_route53_targets as targets,
  type aws_s3 as s3,
  Stack,
} from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { PATHS } from '@muse-recipes/auth/config';
import { ADMIN_DOMAIN_NAME, ADMIN_PAGE } from './config';
import { SITE_CSP } from './edge';

/** The only folders and files of the site bucket the console's host serves. */
export const ADMIN_STATIC = /^\/(static|fonts|brand)\/|^\/(favicon\.ico|favicon\.svg)$/;

/**
 * Source of the CloudFront Function on the console's default behaviour. The
 * console is one page: every URL serves it, except the site's hashed files and
 * fonts it loads. An `/api/` path with no behaviour of its own does not exist
 * on this host. Plain ES5 in a string; `test/admin-edge.test.ts` runs it.
 */
export function adminRewriteFunctionCode(page: string = ADMIN_PAGE): string {
  return `function handler(event) {
  var request = event.request;
  if (/^\\/(api|delivery|mcp)(\\/|$)/.test(request.uri) ||
      (request.method !== 'GET' && request.method !== 'HEAD')) {
    return { statusCode: 404, statusDescription: 'Not Found' };
  }
  if (!${ADMIN_STATIC.toString()}.test(request.uri)) request.uri = ${JSON.stringify(page)};
  return request;
}
`;
}

export interface AdminEdgeProps {
  /** Must be in us-east-1 and cover `admin.ohhana.ai`. */
  readonly certificate: acm.ICertificate;
  readonly hostedZone: route53.IHostedZone;
  readonly siteBucket: s3.Bucket;
  /** The main distribution's access control, shared. */
  readonly bucketAccess: cloudfront.S3OriginAccessControl;
  readonly httpApi: apigwv2.HttpApi;
  readonly mcpUrl: lambda.FunctionUrl;
}

/**
 * `admin.ohhana.ai`: the admin console, on a distribution of its own so the
 * public site's routing is untouched.
 *
 * | Path                    | Origin           | Notes                                   |
 * | ----------------------- | ---------------- | --------------------------------------- |
 * | `/api/admin/*`          | HTTP API         | admin role, checked against the table   |
 * | `/api/auth/admin/*` and session, refresh, logout | HTTP API (auth) | the console's own session |
 * | `/delivery/*`           | MCP Function URL | private screenshots and bundles in review |
 * | `/*`                    | site bucket      | the one page, and the site's static files |
 *
 * Nothing else of the API is reachable here. The page itself is a static shell
 * with no data in it; everything it shows comes from `/api/admin/*`.
 */
export class AdminEdge extends Construct {
  readonly distribution: cloudfront.Distribution;

  constructor(scope: Construct, id: string, props: AdminEdgeProps) {
    super(scope, id);

    const headers = (name: string, csp: string) =>
      new cloudfront.ResponseHeadersPolicy(this, name, {
        responseHeadersPolicyName: `muse-recipes-prod-admin-${name.toLowerCase()}`,
        customHeadersBehavior: {
          customHeaders: [
            { header: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive', override: true },
          ],
        },
        securityHeadersBehavior: {
          strictTransportSecurity: {
            accessControlMaxAge: Duration.days(365),
            includeSubdomains: true,
            override: true,
          },
          contentTypeOptions: { override: true },
          frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
          referrerPolicy: {
            // Sign-in passes a short-lived grant in a URL: never send it on.
            referrerPolicy: cloudfront.HeadersReferrerPolicy.NO_REFERRER,
            override: true,
          },
          contentSecurityPolicy: { contentSecurityPolicy: csp, override: true },
        },
      });
    const pageHeaders = headers('Page', SITE_CSP);
    const apiHeaders = headers('Api', "default-src 'none'; frame-ancestors 'none'");

    const rewrite = new cloudfront.Function(this, 'Rewrite', {
      functionName: 'muse-recipes-prod-admin-rewrite',
      comment: `Serve the admin console page at every ${ADMIN_DOMAIN_NAME} URL`,
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(adminRewriteFunctionCode()),
    });

    const { region, urlSuffix } = Stack.of(this);
    const apiOrigin = new origins.HttpOrigin(
      `${props.httpApi.apiId}.execute-api.${region}.${urlSuffix}`,
    );
    const passThrough = {
      viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
      allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
      cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
      originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
      responseHeadersPolicy: apiHeaders,
    } satisfies Partial<cloudfront.BehaviorOptions>;
    const api = { ...passThrough, origin: apiOrigin };

    this.distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: ADMIN_DOMAIN_NAME,
      domainNames: [ADMIN_DOMAIN_NAME],
      certificate: props.certificate,
      minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      enableIpv6: true,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withBucketDefaults(props.siteBucket, {
          originAccessControlId: props.bucketAccess.originAccessControlId,
        }),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        compress: true,
        responseHeadersPolicy: pageHeaders,
        functionAssociations: [
          { function: rewrite, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST },
        ],
      },
      additionalBehaviors: {
        '/api/admin/*': api,
        [`${PATHS.adminLogin.replace(/\/login$/, '')}/*`]: api,
        [PATHS.session]: api,
        [PATHS.refresh]: api,
        [PATHS.logout]: api,
        '/delivery/*': {
          ...passThrough,
          origin: new origins.FunctionUrlOrigin(props.mcpUrl, {
            readTimeout: Duration.seconds(60),
          }),
        },
      },
    });

    // The site bucket holds nothing private; this distribution reads it like the main one.
    props.siteBucket.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: 'AdminCloudFrontReadSite',
        principals: [new iam.ServicePrincipal('cloudfront.amazonaws.com')],
        conditions: { StringEquals: { 'AWS:SourceArn': this.distribution.distributionArn } },
        actions: ['s3:GetObject'],
        resources: [props.siteBucket.arnForObjects('*')],
      }),
    );

    const record = {
      zone: props.hostedZone,
      recordName: `${ADMIN_DOMAIN_NAME}.`,
      target: route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(this.distribution)),
    };
    new route53.ARecord(this, 'AdminA', record);
    new route53.AaaaRecord(this, 'AdminAaaa', record);
  }
}
