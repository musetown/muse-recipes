import { describe, expect, it } from 'vitest';
import { inventory, synthesize } from './app';

const { stacks, certificate } = synthesize();

describe('CertificateStack', () => {
  it('lives in us-east-1, where CloudFront takes its certificates from', () => {
    expect(stacks.certificate.region).toBe('us-east-1');
  });

  it('retains the deployed legacy certificate and output for staged deployment and rollback', () => {
    expect(inventory(certificate)).toEqual({ 'AWS::CertificateManager::Certificate': 3 });
    certificate.hasResourceProperties('AWS::CertificateManager::Certificate', {
      DomainName: 'muse-recipes.com',
      SubjectAlternativeNames: ['*.muse-recipes.com'],
      ValidationMethod: 'DNS',
      DomainValidationOptions: [
        { DomainName: 'muse-recipes.com', HostedZoneId: { Ref: 'HostedZoneId' } },
      ],
    });
    certificate.hasOutput('PublishOutputRefCertificate4E7ABB08FF286F7F', {
      Value: { Ref: 'Certificate4E7ABB08' },
    });
  });

  it('adds a separate certificate for the admin console, leaving the live one untouched', () => {
    certificate.hasResourceProperties('AWS::CertificateManager::Certificate', {
      DomainName: 'admin.ohhana.ai',
      ValidationMethod: 'DNS',
      DomainValidationOptions: [
        { DomainName: 'admin.ohhana.ai', HostedZoneId: { Ref: 'OhhanaHostedZoneId' } },
      ],
    });
  });

  it('adds one certificate covering all four aliases, validated in the correct zones', () => {
    certificate.hasResourceProperties('AWS::CertificateManager::Certificate', {
      DomainName: 'ohhana.ai',
      SubjectAlternativeNames: ['www.ohhana.ai', 'muse-recipes.com', 'www.muse-recipes.com'],
      ValidationMethod: 'DNS',
      DomainValidationOptions: [
        { DomainName: 'ohhana.ai', HostedZoneId: { Ref: 'OhhanaHostedZoneId' } },
        { DomainName: 'www.ohhana.ai', HostedZoneId: { Ref: 'OhhanaHostedZoneId' } },
        { DomainName: 'muse-recipes.com', HostedZoneId: { Ref: 'HostedZoneId' } },
        { DomainName: 'www.muse-recipes.com', HostedZoneId: { Ref: 'HostedZoneId' } },
      ],
    });
  });

  it('adds an explicit new zone parameter without reinterpreting the saved legacy zone', () => {
    const parameters = certificate.findParameters('*');
    delete parameters.BootstrapVersion;
    expect(Object.keys(parameters).sort()).toEqual(['HostedZoneId', 'OhhanaHostedZoneId']);
    for (const value of Object.values(parameters)) {
      expect(value).toMatchObject({ Type: 'AWS::Route53::HostedZone::Id' });
      expect(value).not.toHaveProperty('Default');
    }
    expect(inventory(certificate)).not.toHaveProperty('AWS::Route53::HostedZone');
  });
});
