import {
  GetCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
  UpdateCommand,
  type DynamoDBDocumentClient,
  type TransactWriteCommandInput,
} from '@aws-sdk/lib-dynamodb';
import { RateLimitError } from '../catalog/rate-limit';
import { CatalogError } from '../catalog/model';
export interface Row {
  PK: string;
  SK: string;
  rev?: number;
  [name: string]: unknown;
}
export interface Change {
  before?: Row;
  after?: Row;
}
export class ProductStore {
  constructor(
    readonly client: DynamoDBDocumentClient,
    readonly table: string,
  ) {}
  async get<T extends Row = Row>(PK: string, SK: string): Promise<T | undefined> {
    const result = await this.client.send(
      new GetCommand({ TableName: this.table, Key: { PK, SK }, ConsistentRead: true }),
    );
    return result.Item as T | undefined;
  }
  async query(PK: string, index?: 'GSI2' | 'GSI3'): Promise<Row[]> {
    const rows: Row[] = [];
    let cursor: Record<string, unknown> | undefined;
    do {
      const key = index ? `${index}PK` : 'PK';
      const result = await this.client.send(
        new QueryCommand({
          TableName: this.table,
          ...(index ? { IndexName: index } : { ConsistentRead: true }),
          KeyConditionExpression: '#pk = :pk',
          ExpressionAttributeNames: { '#pk': key },
          ExpressionAttributeValues: { ':pk': PK },
          ExclusiveStartKey: cursor,
        }),
      );
      rows.push(...((result.Items ?? []) as Row[]));
      cursor = result.LastEvaluatedKey;
    } while (cursor);
    return rows;
  }
  /**
   * Every item whose sort key is one of `kinds` or starts with a `prefixes`
   * entry, for the admin console's counts and user search. It reads the whole
   * table, so it stops after `maxPages` (1 MB each) and says so.
   */
  async scan(kinds: string[], prefixes: string[] = [], maxPages = 40) {
    const rows: Row[] = [];
    let cursor: Record<string, unknown> | undefined;
    let pages = 0;
    do {
      const result = await this.client.send(
        new ScanCommand({
          TableName: this.table,
          FilterExpression: [
            ...kinds.map((_, i) => `SK = :k${i}`),
            ...prefixes.map((_, i) => `begins_with(SK, :p${i})`),
          ].join(' OR '),
          ExpressionAttributeValues: Object.fromEntries([
            ...kinds.map((kind, i) => [`:k${i}`, kind]),
            ...prefixes.map((prefix, i) => [`:p${i}`, prefix]),
          ]) as Record<string, string>,
          ExclusiveStartKey: cursor,
        }),
      );
      rows.push(...((result.Items ?? []) as Row[]));
      cursor = result.LastEvaluatedKey;
    } while (cursor && ++pages < maxPages);
    return { rows, truncated: cursor !== undefined };
  }
  /** Optimistic transactions prevent stale reviews/uploads/deletions from winning. */
  async commit(changes: Change[], activeSub?: string) {
    const items: NonNullable<TransactWriteCommandInput['TransactItems']> = changes.map(
      ({ before, after }) => {
        const row = after ?? before!;
        const condition = before
          ? before.rev === undefined
            ? 'attribute_exists(PK) AND attribute_not_exists(rev)'
            : 'rev = :rev'
          : 'attribute_not_exists(PK)';
        const common = {
          TableName: this.table,
          ConditionExpression: condition,
          ...(before?.rev !== undefined
            ? { ExpressionAttributeValues: { ':rev': before.rev } }
            : {}),
        };
        return after
          ? { Put: { ...common, Item: { ...after, rev: (before?.rev ?? 0) + 1 } } }
          : { Delete: { ...common, Key: { PK: row.PK, SK: row.SK } } };
      },
    );
    if (activeSub)
      items.push({
        ConditionCheck: {
          TableName: this.table,
          Key: { PK: `USER#${activeSub}`, SK: 'PROFILE' },
          ConditionExpression: 'attribute_exists(PK) AND attribute_not_exists(deletedAt)',
        },
      });
    try {
      await this.client.send(new TransactWriteCommand({ TransactItems: items }));
    } catch (e) {
      if (e instanceof Error && e.name === 'TransactionCanceledException')
        throw new CatalogError(409, 'conflict', 'This item changed. Refresh and try again.');
      throw e;
    }
  }
  /** Keep auth-owned profile fields intact, and reserve the public identity atomically. */
  async claimUsername(sub: string, username: string, at: string) {
    try {
      await this.client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: this.table,
                Key: { PK: `USER#${sub}`, SK: 'PROFILE' },
                UpdateExpression: 'SET username = :username, usernameClaimedAt = :at',
                ConditionExpression:
                  'attribute_exists(PK) AND attribute_not_exists(deletedAt) AND attribute_not_exists(username)',
                ExpressionAttributeValues: { ':username': username, ':at': at },
              },
            },
            {
              Put: {
                TableName: this.table,
                Item: {
                  PK: `USERNAME#${username}`,
                  SK: 'CLAIM',
                  username,
                  sub,
                  claimedAt: at,
                  rev: 1,
                },
                ConditionExpression: 'attribute_not_exists(PK)',
              },
            },
          ],
        }),
      );
    } catch (error) {
      if (error instanceof Error && error.name === 'TransactionCanceledException')
        throw new CatalogError(
          409,
          'username_taken',
          'This username is unavailable or your account already has a username.',
        );
      throw error;
    }
  }
  async consume(sub: string, hour: number) {
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { PK: `RATE#upload#${sub}`, SK: `HOUR#${hour}` },
          UpdateExpression: 'SET #ttl = :ttl ADD #count :one',
          ConditionExpression: 'attribute_not_exists(#count) OR #count < :limit',
          ExpressionAttributeNames: { '#ttl': 'ttl', '#count': 'count' },
          ExpressionAttributeValues: { ':ttl': (hour + 2) * 3600, ':one': 1, ':limit': 10 },
        }),
      );
    } catch (e) {
      if (e instanceof Error && e.name === 'ConditionalCheckFailedException')
        throw new RateLimitError(3600);
      throw e;
    }
  }
  async deactivate(sub: string, at: string, purgeAt: string) {
    try {
      await this.client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: this.table,
                Key: { PK: `USER#${sub}`, SK: 'PROFILE' },
                UpdateExpression: 'SET deletedAt = :at, purgeAt = :purge',
                ConditionExpression: 'attribute_exists(PK) AND attribute_not_exists(deletedAt)',
                ExpressionAttributeValues: { ':at': at, ':purge': purgeAt },
              },
            },
            {
              Put: {
                TableName: this.table,
                Item: {
                  PK: `DELETION#${sub}`,
                  SK: 'JOB',
                  sub,
                  purgeAt,
                  GSI3PK: 'DELETION#pending',
                  GSI3SK: purgeAt,
                  rev: 1,
                },
                ConditionExpression: 'attribute_not_exists(PK)',
              },
            },
          ],
        }),
      );
    } catch (e) {
      if (e instanceof Error && e.name === 'TransactionCanceledException')
        throw new CatalogError(409, 'conflict', 'Account deletion is already pending.');
      throw e;
    }
  }
}
