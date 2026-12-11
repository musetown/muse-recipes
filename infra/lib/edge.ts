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
import { WELL_KNOWN_PATH_PATTERN } from '@muse-recipes/auth/config';
import {
  DOMAIN_NAME,
  LEGACY_DOMAIN_NAME,
  PUBLISHED_ASSETS_PREFIX,
  REDIRECT_DOMAIN_NAMES,
  WWW_DOMAIN_NAME,
} from './config';
import { wwwRedirectFunctionCode } from './www-redirect';

/**
 * Content-Security-Policy for the static site: same-origin scripts, styles,
 * images, fonts and API calls, and nothing else. Tighten or extend it together
 * with the frontend (DESIGN.md §3.4).
 */
export const SITE_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: https://muse-recipes-assets-prod.s3.us-west-1.amazonaws.com",
  "font-src 'self'",
  "connect-src 'self' https://muse-recipes-assets-prod.s3.us-west-1.amazonaws.com",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** For responses that are never pages: JSON from the API and MCP, and user-uploaded files. */
export const LOCKED_CSP = "default-src 'none'; frame-ancestors 'none'";

export interface EdgeProps {
  /** Must be in us-east-1 and cover the apex and `www`. */
  readonly certificate: acm.ICertificate;
  /** The verified `ohhana.ai` zone. */
  readonly hostedZone: route53.IHostedZone;
  readonly legacyHostedZone: route53.IHostedZone;
  readonly siteBucket: s3.Bucket;
  readonly assetsBucket: s3.Bucket;
  readonly httpApi: apigwv2.HttpApi;
  readonly mcpUrl: lambda.FunctionUrl;
}

/**
 * The single CloudFront distribution and its DNS (DESIGN.md §3.4). Behaviours,
 * in the order CloudFront matches them:
 *
 * | Path        | Origin              | Cache                                    |
 * | ----------- | ------------------- | ---------------------------------------- |
 * | `/mcp`      | MCP Function URL    | none; every header and method forwarded  |
 * | `/api/*`    | HTTP API            | none; every header and method forwarded  |
 * | `/.well-known/oauth-*` | HTTP API (auth) | none; OAuth metadata for MCP clients |
 * | `/assets/*` | assets bucket (OAC) | 1 day by default                         |
 * | `/*`        | site bucket (OAC)   | as each object's `Cache-Control` says    |
 */
export class Edge extends Construct {
  readonly distribution: cloudfront.Distribution;
  /** The one access control both distributions sign bucket reads with. */
  readonly bucketAccess: cloudfront.S3OriginAccessControl;

  constructor(scope: Construct, id: string, props: EdgeProps) {
    super(scope, id);

    const wwwRedirect = new cloudfront.Function(this, 'WwwRedirect', {
      functionName: 'muse-recipes-prod-www-redirect',
      comment: `301 www and legacy domains to ${DOMAIN_NAME}`,
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(
        wwwRedirectFunctionCode({ apex: DOMAIN_NAME, redirects: REDIRECT_DOMAIN_NAMES }),
      ),
    });
    // On every behaviour, so www never serves content of its own.
    const functionAssociations: cloudfront.FunctionAssociation[] = [
      { function: wwwRedirect, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST },
    ];

    const siteHeaders = this.headersPolicy('SiteHeaders', 'muse-recipes-prod-site', SITE_CSP);
    const lockedHeaders = this.headersPolicy(
      'LockedHeaders',
      'muse-recipes-prod-locked',
      LOCKED_CSP,
    );

    // Viewer-response functions do not run on origin errors (including 401).
    // A response policy adds discovery even when Function URLs rename the header.
    const mcpHeaders = this.headersPolicy('McpHeaders', 'muse-recipes-prod-mcp', LOCKED_CSP, [
      {
        header: 'WWW-Authenticate',
        value: `Bearer resource_metadata="https://${DOMAIN_NAME}/.well-known/oauth-protected-resource/mcp"`,
        override: false,
      },
    ]);

    // One access control for both buckets. The bucket policies below say what
    // the distribution may read; nothing is public.
    const bucketAccess = (this.bucketAccess = new cloudfront.S3OriginAccessControl(
      this,
      'BucketAccess',
      {
        originAccessControlName: 'muse-recipes-prod-buckets',
        signing: cloudfront.Signing.SIGV4_NO_OVERRIDE,
      },
    ));
    const bucketOrigin = (bucket: s3.IBucket) =>
      origins.S3BucketOrigin.withBucketDefaults(bucket, {
        originAccessControlId: bucketAccess.originAccessControlId,
      });

    // Not cached, and the viewer's request goes through whole (Authorization
    // included) apart from Host, which each origin needs to be its own.
    const passThrough = {
      viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
      allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
      cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
      originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
      responseHeadersPolicy: lockedHeaders,
      functionAssociations,
    } satisfies Partial<cloudfront.BehaviorOptions>;

    // Honours each object's Cache-Control, and keeps an object without one for a day.
    const cached = {
      viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
      cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
      compress: true,
      functionAssociations,
    } satisfies Partial<cloudfront.BehaviorOptions>;

    const { region, urlSuffix } = Stack.of(this);
    // One origin for every public file of an approved version.
    const assetsOrigin = bucketOrigin(props.assetsBucket);
    const apiOrigin = new origins.HttpOrigin(
      `${props.httpApi.apiId}.execute-api.${region}.${urlSuffix}`,
    );

    const mcpOrigin = new origins.FunctionUrlOrigin(props.mcpUrl, {
      readTimeout: Duration.seconds(60),
    });

    this.distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: DOMAIN_NAME,
      domainNames: [DOMAIN_NAME, ...REDIRECT_DOMAIN_NAMES],
      certificate: props.certificate,
      minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      enableIpv6: true,
      defaultBehavior: {
        ...cached,
        // A path the bucket does not have gets the site's HTML not-found page
        // (404) from the API instead of S3's XML error. GET/HEAD only, as for
        // every origin group; the API sends it with no-store.
        origin: new origins.OriginGroup({
          primaryOrigin: bucketOrigin(props.siteBucket),
          fallbackOrigin: apiOrigin,
          fallbackStatusCodes: [404],
        }),
        responseHeadersPolicy: siteHeaders,
      },
      // Insertion order is match order.
      additionalBehaviors: {
        '/mcp': {
          ...passThrough,
          // 60 s is the most CloudFront waits without a quota increase; the
          // Lambda itself gives up at 30 s (DESIGN.md §3.8).
          origin: mcpOrigin,
          responseHeadersPolicy: mcpHeaders,
        },
        '/delivery/*': {
          ...passThrough,
          origin: mcpOrigin,
          responseHeadersPolicy: mcpHeaders,
        },
        ...Object.fromEntries(
          [
            '/assets/templates/*/assets/screenshots/thumbs/*-640.webp',
            '/assets/templates/*/assets/screenshots/thumbs/*-1080.webp',
            '/assets/templates/*/assets/thumbs/cover-*.webp',
          ].map((path) => [
            path,
            { ...cached, origin: assetsOrigin, responseHeadersPolicy: lockedHeaders },
          ]),
        ),
        '/assets/templates/*/assets/screenshots/thumbs/*-400.webp': {
          ...cached,
          origin: assetsOrigin,
          responseHeadersPolicy: lockedHeaders,
        },
        // An approved version's icon, resized. The file exists only once a version
        // is approved; drafts and versions in review have no copy here.
        '/assets/templates/*/assets/thumbs/icon-256.webp': {
          ...cached,
          origin: assetsOrigin,
          responseHeadersPolicy: lockedHeaders,
        },
        '/api/*': { ...passThrough, origin: apiOrigin },
        '/': { ...passThrough, origin: apiOrigin, responseHeadersPolicy: siteHeaders },
        '/browse': { ...passThrough, origin: apiOrigin, responseHeadersPolicy: siteHeaders },
        '/index.html': { ...passThrough, origin: apiOrigin, responseHeadersPolicy: siteHeaders },
        '/browse/': { ...passThrough, origin: apiOrigin, responseHeadersPolicy: siteHeaders },
        '/skill': { ...passThrough, origin: apiOrigin },
        '/skill/*': { ...passThrough, origin: apiOrigin },
        '/@*': { ...passThrough, origin: apiOrigin, responseHeadersPolicy: siteHeaders },
        '/creator/*': { ...passThrough, origin: apiOrigin, responseHeadersPolicy: siteHeaders },
        '/s/*': { ...passThrough, origin: apiOrigin, responseHeadersPolicy: siteHeaders },
        // The authorization server's and the resources' OAuth metadata, which
        // RFC 8414 and RFC 9728 put at the root. Only these: the rest of
        // /.well-known/ stays the site's.
        [WELL_KNOWN_PATH_PATTERN]: { ...passThrough, origin: apiOrigin },
        [`/${PUBLISHED_ASSETS_PREFIX}/*`]: {
          ...passThrough,
          origin: mcpOrigin,
          responseHeadersPolicy: mcpHeaders,
        },
      },
    });

    const onlyThisDistribution = {
      principals: [new iam.ServicePrincipal('cloudfront.amazonaws.com')],
      conditions: { StringEquals: { 'AWS:SourceArn': this.distribution.distributionArn } },
    };
    // The whole site is public. ListBucket makes a missing page a 404; without
    // it S3 answers 403 so as not to reveal whether the key exists.
    props.siteBucket.addToResourcePolicy(
      new iam.PolicyStatement({
        ...onlyThisDistribution,
        sid: 'CloudFrontReadSite',
        actions: ['s3:GetObject'],
        resources: [props.siteBucket.arnForObjects('*')],
      }),
    );
    props.siteBucket.addToResourcePolicy(
      new iam.PolicyStatement({
        ...onlyThisDistribution,
        sid: 'CloudFrontListSite',
        actions: ['s3:ListBucket'],
        resources: [props.siteBucket.bucketArn],
      }),
    );
    // Published assets only. Drafts stay out of CloudFront's reach.
    props.assetsBucket.addToResourcePolicy(
      new iam.PolicyStatement({
        ...onlyThisDistribution,
        sid: 'CloudFrontReadPublishedAssets',
        actions: ['s3:GetObject'],
        resources: [
          ...[
            'assets/templates/*/assets/screenshots/thumbs/*-640.webp',
            'assets/templates/*/assets/screenshots/thumbs/*-1080.webp',
            'assets/templates/*/assets/thumbs/cover-*.webp',
          ].map((path) => props.assetsBucket.arnForObjects(path)),
          props.assetsBucket.arnForObjects(
            `${PUBLISHED_ASSETS_PREFIX}/templates/*/assets/screenshots/thumbs/*-400.webp`,
          ),
          props.assetsBucket.arnForObjects(
            `${PUBLISHED_ASSETS_PREFIX}/templates/*/assets/thumbs/icon-256.webp`,
          ),
        ],
      }),
    );

    const target = route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(this.distribution));
    for (const [id, recordName, zone] of [
      // Preserve the deployed logical IDs and old records; add the new zone.
      ['Apex', LEGACY_DOMAIN_NAME, props.legacyHostedZone],
      ['Www', `www.${LEGACY_DOMAIN_NAME}`, props.legacyHostedZone],
      ['OhhanaApex', DOMAIN_NAME, props.hostedZone],
      ['OhhanaWww', WWW_DOMAIN_NAME, props.hostedZone],
    ] as const) {
      const record = { zone, recordName: `${recordName}.`, target };
      new route53.ARecord(this, `${id}A`, record);
      new route53.AaaaRecord(this, `${id}Aaaa`, record);
    }
  }

  private headersPolicy(
    id: string,
    name: string,
    csp: string,
    customHeaders: cloudfront.ResponseCustomHeader[] = [],
  ): cloudfront.ResponseHeadersPolicy {
    return new cloudfront.ResponseHeadersPolicy(this, id, {
      responseHeadersPolicyName: name,
      ...(customHeaders.length ? { customHeadersBehavior: { customHeaders } } : {}),
      securityHeadersBehavior: {
        strictTransportSecurity: {
          accessControlMaxAge: Duration.days(365),
          includeSubdomains: true,
          override: true,
        },
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
        referrerPolicy: {
          referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
          override: true,
        },
        contentSecurityPolicy: { contentSecurityPolicy: csp, override: true },
      },
    });
  }
}
