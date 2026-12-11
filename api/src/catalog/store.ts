import {
  GetCommand,
  QueryCommand,
  UpdateCommand,
  TransactWriteCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import {
  CatalogError,
  type CatalogStore,
  type Metadata,
  type Profile,
  type Version,
  templateKey,
  versionKey,
} from './model';

/** GSI1 contains only browse metadata; full version payloads never enter it. */
export class DynamoCatalogStore implements CatalogStore {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly table: string,
    private readonly payload?: (
      key: string,
    ) => Promise<{ manifest: Version['manifest']; masterPrompt: string }>,
  ) {}

  async published(partition: 'published' | 'unlisted' = 'published'): Promise<Metadata[]> {
    const items: Metadata[] = [];
    let cursor: Record<string, unknown> | undefined;
    do {
      const result = await this.client.send(
        new QueryCommand({
          TableName: this.table,
          IndexName: 'GSI1',
          KeyConditionExpression: 'GSI1PK = :published',
          ExpressionAttributeValues: { ':published': `STATUS#${partition}` },
          Limit: 100,
          ExclusiveStartKey: cursor,
        }),
      );
      items.push(...((result.Items ?? []) as Metadata[]));
      cursor = result.LastEvaluatedKey;
      // Never return a misleading partial popular/rating sort beyond the v1 ceiling.
      if (items.length > 2000 || (items.length === 2000 && cursor)) {
        throw new CatalogError(503, 'catalog_capacity', 'Catalog indexing needs an upgrade.');
      }
    } while (cursor);
    return items;
  }
  private async get<T>(PK: string, SK: string): Promise<T | undefined> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.table,
        Key: { PK, SK },
        ConsistentRead: true,
      }),
    );
    return result.Item as T | undefined;
  }
  async shortSlug(id: string) {
    const row = await this.get<{ slug: string }>(`SHORT#${id}`, 'LOOKUP');
    return row?.slug;
  }
  metadata(slug: string) {
    return this.get<Metadata>(templateKey(slug), 'METADATA');
  }
  /** Browse image lookup must not fetch the version's prompt payload. */
  async imagePrefix(slug: string, version: string) {
    const row = await this.get<Pick<Version, 'status' | 'assetPrefix'>>(
      templateKey(slug),
      versionKey(version),
    );
    return row?.status === 'published' ? row.assetPrefix : undefined;
  }
  async version(slug: string, version: string) {
    const row = await this.get<Version & { payloadKey?: string }>(
      templateKey(slug),
      versionKey(version),
    );
    if (row?.status === 'published' && row.payloadKey) {
      if (!this.payload) throw new Error('Version payload reader missing');
      return { ...row, ...(await this.payload(row.payloadKey)) };
    }
    return row;
  }
  profile(sub: string) {
    return this.get<Profile>(`USER#${sub}`, 'PROFILE');
  }

  async consume(
    key: string,
    limit: number,
    now: number,
    options: { window?: number; member?: string } = {},
  ): Promise<boolean> {
    const seconds = options.window ?? 60;
    const window = Math.floor(now / seconds);
    const Key = { PK: `RATE#${key}`, SK: `${seconds === 60 ? 'MINUTE' : 'WINDOW'}#${window}` };
    const memberKey = options.member
      ? { PK: Key.PK, SK: `${Key.SK}#${options.member}` }
      : undefined;
    if (memberKey && (await this.get(memberKey.PK, memberKey.SK))) return true;
    const update = {
      TableName: this.table,
      Key,
      UpdateExpression: 'SET #ttl = :ttl ADD #count :one',
      ConditionExpression: 'attribute_not_exists(#count) OR #count < :limit',
      ExpressionAttributeNames: { '#ttl': 'ttl', '#count': 'count' },
      ExpressionAttributeValues: { ':ttl': (window + 2) * seconds, ':one': 1, ':limit': limit },
    };
    try {
      if (memberKey) {
        await this.client.send(
          new TransactWriteCommand({
            TransactItems: [
              { Update: update },
              {
                Put: {
                  TableName: this.table,
                  Item: { ...memberKey, ttl: (window + 2) * seconds },
                  ConditionExpression: 'attribute_not_exists(PK)',
                },
              },
            ],
          }),
        );
      } else await this.client.send(new UpdateCommand(update));
      return true;
    } catch (error) {
      if (error instanceof Error && error.name === 'ConditionalCheckFailedException') return false;
      if (memberKey && error instanceof Error && error.name === 'TransactionCanceledException') {
        // A concurrent request for the same slug already paid its allowance.
        if (await this.get(memberKey.PK, memberKey.SK)) return true;
        const row = await this.get<{ count: number }>(Key.PK, Key.SK);
        if ((row?.count ?? 0) >= limit) return false;
      }
      throw error;
    }
  }
}
