import {
  CfnParameter,
  Stack,
  type StackProps,
  aws_certificatemanager as acm,
  aws_route53 as route53,
} from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { DOMAIN_NAME, PROJECT_TAG } from './config';

/**
 * The TLS certificate for the distribution (DESIGN.md §3.4). CloudFront only
 * accepts certificates from us-east-1, so this stack must be deployed there;
 * the main stack reads the certificate across regions.
 *
 * It also takes the one deploy input about DNS: the ID of the existing
 * `muse-recipes.com` hosted zone. CloudFormation remembers a parameter's value,
 * so it is passed on the first deploy only.
 */
export class CertificateStack extends Stack {
  readonly certificate: acm.ICertificate;
  /** The existing zone. Not created or changed here, except for the validation record. */
  readonly hostedZone: route53.IHostedZone;

  constructor(scope: Construct, id: string, props: StackProps = {}) {
    super(scope, id, { ...props, tags: { ...props.tags, [PROJECT_TAG.key]: PROJECT_TAG.value } });

    const hostedZoneId = new CfnParameter(this, 'HostedZoneId', {
      type: 'AWS::Route53::HostedZone::Id',
      description: `ID of the existing Route 53 public hosted zone for ${DOMAIN_NAME}.`,
    });

    this.hostedZone = route53.PublicHostedZone.fromHostedZoneAttributes(this, 'HostedZone', {
      hostedZoneId: hostedZoneId.valueAsString,
      zoneName: DOMAIN_NAME,
    });

    // DNS-validated: ACM writes one CNAME into the zone and renews on its own.
    this.certificate = new acm.Certificate(this, 'Certificate', {
      domainName: DOMAIN_NAME,
      subjectAlternativeNames: [`*.${DOMAIN_NAME}`],
      validation: acm.CertificateValidation.fromDns(this.hostedZone),
    });
  }
}
