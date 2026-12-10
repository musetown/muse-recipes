import type { Row } from './store';

/** Expiring private state is physically cleaned by the existing hourly worker. */
export function expireInstallState<T extends Row>(row: T, at: string): T {
  const result: Row = { ...row };
  const archives = (row.archivedSlotValues ?? {}) as Record<
    string,
    { value: unknown; expiresAt: string }
  >;
  result.archivedSlotValues = Object.fromEntries(
    Object.entries(archives).filter(([, value]) => value.expiresAt > at),
  );
  const pending = row.pending as { expiresAt: string } | undefined;
  if (pending && pending.expiresAt <= at) delete result.pending;
  const dates = Object.values(result.archivedSlotValues as typeof archives).map(
    (value) => value.expiresAt,
  );
  if (result.pending) dates.push((result.pending as { expiresAt: string }).expiresAt);
  delete result.GSI3PK;
  delete result.GSI3SK;
  if (dates.length) {
    result.GSI3PK = 'INSTALL#expiry';
    result.GSI3SK = dates.sort()[0]!;
  }
  return result as T;
}
