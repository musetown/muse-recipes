import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { recipeSeed } from './recipe';

const args = process.argv.slice(2);
if (args.some((arg) => arg !== '--execute' && !arg.startsWith('--table=')))
  throw new Error('Usage: seed [--execute --table=<table>]');
const seed = await recipeSeed();
const items = [
  seed.metadata,
  seed.version,
  { PK: `SHORT#${seed.metadata.shortId}`, SK: 'LOOKUP', slug: seed.metadata.slug },
];
if (!args.includes('--execute')) {
  console.info(
    JSON.stringify(
      {
        mode: 'preview',
        writes: items.map((item) => ({ PK: item.PK, SK: item.SK })),
        version: seed.version.version,
        launch_gates:
          'Recipe #1 screenshots and fresh-paste verification are still required. No AWS calls were made.',
      },
      null,
      2,
    ),
  );
} else {
  // An explicit future deploy decision is still required. Never publish the unfinished fixture.
  const { assets, verification } = seed.version.manifest;
  if (
    assets.screenshots.some((image) => image.sha256 === null) ||
    verification.fidelity_score < 80 ||
    verification.method !== 'fresh-paste'
  ) {
    throw new Error(
      'Seed publication blocked: complete the Recipe #1 screenshots and fresh-paste launch gates first.',
    );
  }
  const table = args.find((arg) => arg.startsWith('--table='))?.slice('--table='.length);
  if (!table) throw new Error('--table is required with --execute');
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-west-1' }));
  await client.send(
    new TransactWriteCommand({
      TransactItems: items.map((Item) => ({
        Put: {
          TableName: table,
          Item,
          ConditionExpression: 'attribute_not_exists(PK)',
        },
      })),
    }),
  );
  console.info('Seed created atomically; existing items are never overwritten.');
}
