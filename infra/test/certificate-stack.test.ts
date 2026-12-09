import { describe, expect, it } from 'vitest';
import { inventory, synthesize } from './app';

const { stacks, certificate } = synthesize();

describe('CertificateStack', () => {
  it('lives in us-east-1, where CloudFront takes its certificates from', () => {
    expect(stacks.certificate.region).toBe('us-east-1');
  });

  it('creates the certificate and nothing else', () => {
    expect(inventory(certificate)).toEqual({ 'AWS::CertificateManager::Certificate': 1 });
  });

  it('covers the apex and every subdomain, validated through the existing zone', () => {
    certificate.hasResourceProperties('AWS::CertificateManager::Certificate', {
      DomainName: 'muse-recipes.com',
      SubjectAlternativeNames: ['*.muse-recipes.com'],
      ValidationMethod: 'DNS',
      DomainValidationOptions: [
        { DomainName: 'muse-recipes.com', HostedZoneId: { Ref: 'HostedZoneId' } },
      ],
    });
  });

  it('takes the hosted zone ID as its only parameter, typed so CloudFormation checks it', () => {
    const parameters = certificate.findParameters('*');
    delete parameters.BootstrapVersion; // CDK's own
    expect(Object.keys(parameters)).toEqual(['HostedZoneId']);
    expect(parameters.HostedZoneId).toMatchObject({ Type: 'AWS::Route53::HostedZone::Id' });
    expect(parameters.HostedZoneId).not.toHaveProperty('Default');
  });

  it('creates no hosted zone: the zone already exists', () => {
    expect(inventory(certificate)).not.toHaveProperty('AWS::Route53::HostedZone');
  });
});
