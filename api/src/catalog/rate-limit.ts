import { createHash } from 'node:crypto';
import type { CatalogStore } from './model';
import { CatalogError } from './model';

export class RateLimitError extends CatalogError {
  constructor(readonly retryAfter: number) {
    super(429, 'rate_limited', 'Too many requests. Try again later.');
  }
}
/** Identity is from a verified JWT or the platform's connection address, never X-Forwarded-For. */
export async function throttle(
  store: CatalogStore,
  sourceIp: string,
  sub: string | undefined,
  updates = false,
  now = Math.floor(Date.now() / 1000),
) {
  const identity = sub ? `user:${sub}` : `ip:${sourceIp}`;
  const key = createHash('sha256')
    .update(`${updates ? 'updates' : 'reads'}:${identity}`)
    .digest('hex');
  if (!(await store.consume(key, updates ? 30 : sub ? 300 : 60, now)))
    throw new RateLimitError(60 - (now % 60));
}
