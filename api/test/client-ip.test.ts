import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import { clientIp } from '../src/catalog/client-ip';
import ranges from '../src/catalog/cloudfront-ranges.json';

const event = (sourceIp: string, forwarded: string) =>
  ({
    requestContext: { http: { sourceIp } },
    headers: { 'x-forwarded-for': forwarded },
  }) as APIGatewayProxyEventV2;
describe('trusted CloudFront viewer address', () => {
  const edge = ranges.prefixes[0]!.split('/')[0]!;
  it('ignores spoofed forwarding headers on direct origin requests', () => {
    expect(clientIp(event('192.0.2.1', '203.0.113.44'))).toBe('192.0.2.1');
  });
  it('uses the appended viewer, never a caller-supplied earlier address', () => {
    expect(clientIp(event(edge, '203.0.113.44, 192.0.2.1'))).toBe('192.0.2.1');
    expect(clientIp(event(edge, '203.0.113.44, 2001:db8::1'))).toBe('2001:db8::1');
    expect(clientIp(event(edge, `203.0.113.44, 192.0.2.1, ${edge}`))).toBe('192.0.2.1');
  });
  it('keeps a connection budget when the forwarded value is missing or malformed', () => {
    expect(clientIp(event(edge, ''))).toBe(edge);
    expect(clientIp(event(edge, '192.0.2.1, invalid'))).toBe(edge);
  });
});
