import { ScanCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { CatalogError } from './model';
import { ProductStore, type Row } from '../product/store';
import { newShortId, shortKey } from './short-id';
/** Idempotent, paginated migration including drafts, unlisted and removed templates.
 * Metadata and the unique lookup reservation commit together; concurrent edits retry fresh.
 */
export async function backfillShortIds(client: DynamoDBDocumentClient, table: string) {
  const store = new ProductStore(client, table);
  let cursor: Record<string, unknown> | undefined;
  let count = 0;
  do {
    const page = await client.send(
      new ScanCommand({
        TableName: table,
        ConsistentRead: true,
        FilterExpression: 'begins_with(PK, :prefix) AND SK = :metadata',
        ExpressionAttributeValues: { ':prefix': 'TEMPLATE#', ':metadata': 'METADATA' },
        ProjectionExpression: 'PK, SK',
        ExclusiveStartKey: cursor,
      }),
    );
    for (const key of page.Items ?? []) {
      let complete = false;
      for (let attempt = 0; attempt < 10; attempt++) {
        const row = await store.get(key.PK as string, 'METADATA');
        if (!row) {
          complete = true;
          break;
        }
        const id = typeof row.shortId === 'string' ? row.shortId : newShortId();
        const lookup = await store.get(shortKey(id), 'LOOKUP');
        if (lookup) {
          if (lookup.slug !== row.slug) throw new Error('Conflicting short ID reservation');
          if (row.shortId) {
            complete = true;
            break;
          }
        }
        try {
          await store.commit([
            { before: row, after: { ...row, shortId: id } },
            ...(!lookup
              ? [{ after: { PK: shortKey(id), SK: 'LOOKUP', slug: row.slug } as Row }]
              : []),
          ]);
          count++;
          complete = true;
          break;
        } catch (error) {
          if (!(error instanceof CatalogError && error.status === 409)) throw error;
        }
      }
      if (!complete)
        throw new Error('Short ID migration could not commit after concurrent changes');
    }
    cursor = page.LastEvaluatedKey;
  } while (cursor);
  return count;
}
