import {
  CfnParameter,
  CfnOutput,
  Stack,
  type StackProps,
  aws_certificatemanager as acm,
  aws_route53 as route53,
} from 'aws-cdk-lib';
import { Construct } from 'constructs';
import {
  ADMIN_DOMAIN_NAME,
  DOMAIN_NAME,
  LEGACY_DOMAIN_NAME,
  PROJECT_TAG,
  REDIRECT_DOMAIN_NAMES,
} from './config';

/**
 * The TLS certificate for the distribution (DESIGN.md §3.4). CloudFront only
 * accepts certificates from us-east-1, so this stack must be deployed there;
 * the main stack reads the certificate across regions.
 *
 * It preserves the existing legacy zone parameter and adds an explicit
 * Ohhana zone parameter. CloudFormation remembers both after initial setup.
 */
export class CertificateStack extends Stack {
  readonly certificate: acm.ICertificate;
  /** For the admin console's own distribution. */
  readonly adminCertificate: acm.ICertificate;
  /** The existing zone. Not created or changed here, except for the validation record. */
  readonly hostedZone: route53.IHostedZone;
  readonly legacyHostedZone: route53.IHostedZone;

  constructor(scope: Construct, id: string, props: StackProps = {}) {
    super(scope, id, { ...props, tags: { ...props.tags, [PROJECT_TAG.key]: PROJECT_TAG.value } });

    const hostedZoneId = new CfnParameter(this, 'HostedZoneId', {
      type: 'AWS::Route53::HostedZone::Id',
      description: `ID of the existing Route 53 public hosted zone for ${LEGACY_DOMAIN_NAME}; preserve its deployed value.`,
    });

    this.legacyHostedZone = route53.PublicHostedZone.fromHostedZoneAttributes(this, 'HostedZone', {
      hostedZoneId: hostedZoneId.valueAsString,
      zoneName: LEGACY_DOMAIN_NAME,
    });

    // Keep the old certificate's logical ID and properties for a staged cutover
    // and rollback. Never replace a certificate still attached to CloudFront.
    const legacyCertificate = new acm.Certificate(this, 'Certificate', {
      domainName: LEGACY_DOMAIN_NAME,
      subjectAlternativeNames: [`*.${LEGACY_DOMAIN_NAME}`],
      validation: acm.CertificateValidation.fromDns(this.legacyHostedZone),
    });
    // The deployed main stack still reads this output until its later update.
    // Preserve the original CDK-generated output across the certificate phase.
    new CfnOutput(this, 'LegacyCertificateArn', {
      value: legacyCertificate.certificateArn,
    }).overrideLogicalId('PublishOutputRefCertificate4E7ABB08FF286F7F');

    const ohhanaHostedZoneId = new CfnParameter(this, 'OhhanaHostedZoneId', {
      type: 'AWS::Route53::HostedZone::Id',
      description: `ID of the verified, publicly delegated ${DOMAIN_NAME} zone in this account.`,
    });
    this.hostedZone = route53.PublicHostedZone.fromHostedZoneAttributes(this, 'OhhanaHostedZone', {
      hostedZoneId: ohhanaHostedZoneId.valueAsString,
      zoneName: DOMAIN_NAME,
    });
    this.certificate = new acm.Certificate(this, 'OhhanaCertificate', {
      domainName: DOMAIN_NAME,
      subjectAlternativeNames: REDIRECT_DOMAIN_NAMES,
      validation: acm.CertificateValidation.fromDnsMultiZone({
        [DOMAIN_NAME]: this.hostedZone,
        [`www.${DOMAIN_NAME}`]: this.hostedZone,
        [LEGACY_DOMAIN_NAME]: this.legacyHostedZone,
        [`www.${LEGACY_DOMAIN_NAME}`]: this.legacyHostedZone,
      }),
    });
    // A certificate of its own: adding a name to the one above would replace
    // a certificate that is attached to the live distribution.
    this.adminCertificate = new acm.Certificate(this, 'AdminCertificate', {
      domainName: ADMIN_DOMAIN_NAME,
      validation: acm.CertificateValidation.fromDns(this.hostedZone),
    });
  }
}
