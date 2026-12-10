import { createHash } from 'node:crypto';
import type { CatalogStore } from './model';
import { CatalogError } from './model';

export class RateLimitError extends CatalogError {
  constructor(readonly retryAfter: number) {
    super(429, 'rate_limited', 'Too many requests. Try again later.');
  }
}
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const identities = (ip: string, sub?: string) => [`ip:${ip}`, ...(sub ? [`user:${sub}`] : [])];
/** Enforce both budgets; rotating accounts cannot bypass the connection-address budget. */
export async function throttle(
  store: CatalogStore,
  sourceIp: string,
  sub: string | undefined,
  updates = false,
  now = Math.floor(Date.now() / 1000),
) {
  for (const identity of identities(sourceIp, sub)) {
    const limit = updates ? 30 : identity.startsWith('user:') ? 120 : 180;
    if (!(await store.consume(hash(`${updates ? 'updates' : 'reads'}:${identity}`), limit, now)))
      throw new RateLimitError(60 - (now % 60));
  }
}

/** Count distinct probes, including nonexistent slugs, across API, pages and MCP.
 * Repeated work on one template doesn't consume the distinct-template allowance.
 * Digests rotate hourly; neither tokens, slugs, account IDs nor raw addresses enter logs.
 */
export async function harvest(
  store: CatalogStore,
  ip: string,
  sub: string | undefined,
  activity: { slug?: unknown; bundle?: boolean; missing?: boolean },
  now = Math.floor(Date.now() / 1000),
  log: (entry: Record<string, unknown>) => void = (entry) => console.warn(entry),
) {
  const slug = typeof activity.slug === 'string' ? activity.slug.slice(0, 200) : undefined;
  for (const identity of identities(ip, sub)) {
    const actor = hash(`${Math.floor(now / 3600)}:${identity}`);
    const checks = [
      ...(slug
        ? [{ kind: 'distinct_templates', limit: 120, member: hash(slug.replace(/^template:/, '')) }]
        : []),
      ...(activity.bundle ? [{ kind: 'bundle_volume', limit: 60, member: undefined }] : []),
      ...(activity.missing ? [{ kind: 'missing_templates', limit: 20, member: undefined }] : []),
    ];
    for (const check of checks) {
      if (
        !(await store.consume(hash(`${check.kind}:${identity}`), check.limit, now, {
          window: check.kind === 'missing_templates' ? 60 : 3600,
          member: check.member,
        }))
      ) {
        log({ event: 'harvest_detected', pattern: check.kind, actor });
        const window = check.kind === 'missing_templates' ? 60 : 3600;
        throw new RateLimitError(window - (now % window));
      }
    }
  }
}

/** Public update checks get the same probe budget as direct slug lookups. */
export async function harvestUpdates(
  store: CatalogStore,
  ip: string,
  sub: string | undefined,
  input: unknown,
) {
  if (
    !input ||
    typeof input !== 'object' ||
    !('installed' in input) ||
    !Array.isArray(input.installed)
  )
    return;
  if (input.installed.length > 50) return; // Catalog validation rejects oversized batches without reading rows.
  for (const entry of input.installed as unknown[]) {
    if (entry && typeof entry === 'object' && 'template_id' in entry)
      await harvest(store, ip, sub, { slug: entry.template_id });
  }
}
