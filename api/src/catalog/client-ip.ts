import { BlockList, isIP } from 'node:net';
import ranges from './cloudfront-ranges.json';

// AWS-published CLOUDFRONT_ORIGIN_FACING ranges. Unknown proxies fail closed to
// their connection-address budget; refresh this snapshot when AWS changes it.
const proxies = new BlockList();
for (const prefix of ranges.prefixes) {
  const [address, bits] = prefix.split('/');
  proxies.addSubnet(address!, Number(bits), isIP(address!) === 6 ? 'ipv6' : 'ipv4');
}
const trusted = (address: string) => {
  const family = isIP(address);
  return family !== 0 && proxies.check(address, family === 6 ? 'ipv6' : 'ipv4');
};

/** CloudFront appends the actual viewer to XFF; ignore all earlier caller values. */
export function clientIp(event: {
  requestContext: { http: { sourceIp: string } };
  headers: Record<string, string | undefined>;
}): string {
  let address = event.requestContext.http.sourceIp;
  const forwarded = (event.headers['x-forwarded-for'] ?? event.headers['X-Forwarded-For'] ?? '')
    .split(',')
    .map((part) => part.trim());
  while (trusted(address) && forwarded.length) {
    const next = forwarded.pop()!;
    if (!isIP(next)) break;
    address = next;
  }
  return address;
}
