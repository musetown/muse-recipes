import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { backfillShortIds } from '../api/src/catalog/backfill-short-ids';

async function main() {
  const table = process.env.TABLE_NAME;
  if (!table) throw new Error('TABLE_NAME required');
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  console.info(`Backfilled ${await backfillShortIds(client, table)} template URLs.`);
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Short ID backfill failed');
  process.exitCode = 1;
});
