import type { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { CreateTableCommand, DescribeTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { Role } from '../../src/config';
import dynalite from 'dynalite';
import { DynamoAuthStore } from '../../src/lib/dynamo-store';

/**
 * A real DynamoDB API in memory (dynalite), so the store's condition
 * expressions run as DynamoDB runs them, not as a fake imagines them.
 */
export async function startDynamo(options: { createTableMs?: number } = {}): Promise<{
  doc: DynamoDBDocumentClient;
  newStore: () => Promise<DynamoAuthStore>;
  setRole: (store: DynamoAuthStore, sub: string, role: Role) => Promise<void>;
  stop: () => Promise<void>;
}> {
  const server = dynalite({ createTableMs: options.createTableMs ?? 0 });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const client = new DynamoDBClient({
    endpoint: `http://127.0.0.1:${port}`,
    region: 'us-west-1',
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
  });
  const doc = DynamoDBDocumentClient.from(client, {
    marshallOptions: { removeUndefinedValues: true },
  });

  let tables = 0;
  const newStore = async () => {
    const tableName = `auth-test-${++tables}`;
    await client.send(
      new CreateTableCommand({
        TableName: tableName,
        BillingMode: 'PAY_PER_REQUEST',
        AttributeDefinitions: [
          { AttributeName: 'PK', AttributeType: 'S' },
          { AttributeName: 'SK', AttributeType: 'S' },
        ],
        KeySchema: [
          { AttributeName: 'PK', KeyType: 'HASH' },
          { AttributeName: 'SK', KeyType: 'RANGE' },
        ],
      }),
    );
    // CreateTable returns CREATING. Even createTableMs: 0 activates on a later
    // timer, so the first registration can race it and return 500/unknown_client.
    for (let attempt = 0; attempt < 100; attempt++) {
      const table = await client.send(new DescribeTableCommand({ TableName: tableName }));
      if (table.Table?.TableStatus === 'ACTIVE') return new DynamoAuthStore(doc, tableName);
      await delay(10);
    }
    throw new Error('Test DynamoDB table did not become ACTIVE.');
  };

  /** What Yash does by hand in the table to make someone a reviewer or admin. */
  const setRole = async (store: DynamoAuthStore, sub: string, role: Role) => {
    await doc.send(
      new UpdateCommand({
        TableName: store.tableName,
        Key: { PK: `USER#${sub}`, SK: 'PROFILE' },
        UpdateExpression: 'SET #role = :role',
        ExpressionAttributeNames: { '#role': 'role' },
        ExpressionAttributeValues: { ':role': role },
      }),
    );
  };

  return {
    doc,
    newStore,
    setRole,
    stop: async () => {
      client.destroy();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}
