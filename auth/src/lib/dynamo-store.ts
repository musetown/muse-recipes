import {
  type DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type {
  AuthStore,
  AuthorizationCode,
  GoogleIdentity,
  OAuthClient,
  Redemption,
  RevocationReason,
  Session,
  User,
} from './store';

const DAY = 24 * 60 * 60;

const userKey = (sub: string) => ({ PK: `USER#${sub}`, SK: 'PROFILE' });
const sessionKey = (sub: string, sessionId: string) => ({
  PK: `USER#${sub}`,
  SK: `SESSION#${sessionId}`,
});
const clientKey = (clientId: string) => ({ PK: `OAUTHCLIENT#${clientId}`, SK: 'CLIENT' });
const codeKey = (codeHash: string) => ({ PK: `AUTHCODE#${codeHash}`, SK: 'AUTHCODE' });

function isConditionFailure(error: unknown): boolean {
  return error instanceof Error && error.name === 'ConditionalCheckFailedException';
}

/** An item without its keys and bookkeeping attributes, as the record it stores. */
function record<T>(item: Record<string, unknown> | undefined): T | undefined {
  if (!item) return undefined;
  const rest = { ...item };
  for (const name of ['PK', 'SK', 'entity', 'ttl']) delete rest[name];
  return rest as T;
}

/**
 * `AuthStore` on the single DynamoDB table. Every write is one item and every
 * rule that must hold under concurrency is a condition on that write, so there
 * are no transactions and no read-then-write races.
 *
 * `ttl` is the table's time-to-live attribute (seconds since the epoch).
 * DynamoDB deletes expired items within a day or two, not at once, so nothing
 * here relies on an expired item being gone: expiry is always checked as well.
 */
export class DynamoAuthStore implements AuthStore {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    readonly tableName: string,
  ) {}

  async signInUser(identity: GoogleIdentity, now: Date): Promise<User> {
    const at = now.toISOString();
    // One write, whether or not the user exists: role and createdAt are kept
    // when they are there, everything Google reports is replaced.
    const result = await this.client.send(
      new UpdateCommand({
        TableName: this.tableName,
        Key: userKey(identity.sub),
        UpdateExpression:
          'SET #entity = :entity, #sub = :sub, #email = :email, #name = :name, ' +
          '#role = if_not_exists(#role, :role), ' +
          '#createdAt = if_not_exists(#createdAt, :at), #lastSeenAt = :at' +
          (identity.picture === undefined ? ' REMOVE #picture' : ', #picture = :picture'),
        ExpressionAttributeNames: {
          '#entity': 'entity',
          '#sub': 'sub',
          '#email': 'email',
          '#name': 'name',
          '#picture': 'picture',
          '#role': 'role',
          '#createdAt': 'createdAt',
          '#lastSeenAt': 'lastSeenAt',
        },
        ExpressionAttributeValues: {
          ':entity': 'user',
          ':sub': identity.sub,
          ':email': identity.email,
          ':name': identity.name,
          ':picture': identity.picture,
          ':role': 'user',
          ':at': at,
        },
        ReturnValues: 'ALL_NEW',
      }),
    );
    return record<User>(result.Attributes) as User;
  }

  async getUser(sub: string): Promise<User | undefined> {
    const result = await this.client.send(
      new GetCommand({ TableName: this.tableName, Key: userKey(sub), ConsistentRead: true }),
    );
    return record<User>(result.Item);
  }

  async touchUser(sub: string, now: Date): Promise<User | undefined> {
    try {
      const result = await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: userKey(sub),
          UpdateExpression: 'SET #lastSeenAt = :at',
          ConditionExpression: 'attribute_exists(PK)',
          ExpressionAttributeNames: { '#lastSeenAt': 'lastSeenAt' },
          ExpressionAttributeValues: { ':at': now.toISOString() },
          ReturnValues: 'ALL_NEW',
        }),
      );
      return record<User>(result.Attributes);
    } catch (error) {
      if (isConditionFailure(error)) return undefined;
      throw error;
    }
  }

  async createClient(client: OAuthClient, expiresAt: number): Promise<void> {
    await this.client.send(
      new PutCommand({
        TableName: this.tableName,
        Item: { ...clientKey(client.clientId), entity: 'oauth_client', ...client, ttl: expiresAt },
        ConditionExpression: 'attribute_not_exists(PK)',
      }),
    );
  }

  async getClient(clientId: string, now: number): Promise<OAuthClient | undefined> {
    const result = await this.client.send(
      new GetCommand({ TableName: this.tableName, Key: clientKey(clientId), ConsistentRead: true }),
    );
    const ttl: unknown = result.Item?.ttl;
    if (typeof ttl === 'number' && ttl <= now) return undefined;
    return record<OAuthClient>(result.Item);
  }

  async keepClient(clientId: string): Promise<void> {
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: clientKey(clientId),
          UpdateExpression: 'REMOVE #ttl',
          // Only while it still expires: a kept client costs no write.
          ConditionExpression: 'attribute_exists(#ttl)',
          ExpressionAttributeNames: { '#ttl': 'ttl' },
        }),
      );
    } catch (error) {
      if (!isConditionFailure(error)) throw error;
    }
  }

  async createAuthorizationCode(code: AuthorizationCode): Promise<void> {
    await this.client.send(
      new PutCommand({
        TableName: this.tableName,
        // Kept a day past its expiry, so a late replay is still recognised.
        Item: {
          ...codeKey(code.codeHash),
          entity: 'authorization_code',
          ...code,
          ttl: code.expiresAt + DAY,
        },
        ConditionExpression: 'attribute_not_exists(PK)',
      }),
    );
  }

  async redeemAuthorizationCode(codeHash: string, now: number): Promise<Redemption> {
    const strip = (item: Record<string, unknown> | undefined) => {
      const code = record<AuthorizationCode & { usedAt?: number }>(item);
      if (!code) return undefined;
      const rest: Partial<typeof code> = { ...code };
      delete rest.usedAt;
      return rest as AuthorizationCode;
    };
    try {
      const result = await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: codeKey(codeHash),
          UpdateExpression: 'SET #usedAt = :now',
          // The condition is what makes a code single-use: of any number of
          // simultaneous requests, DynamoDB lets exactly one through.
          ConditionExpression: 'attribute_exists(PK) AND attribute_not_exists(#usedAt)',
          ExpressionAttributeNames: { '#usedAt': 'usedAt' },
          ExpressionAttributeValues: { ':now': now },
          ReturnValues: 'ALL_NEW',
        }),
      );
      const code = strip(result.Attributes);
      return code ? { outcome: 'redeemed', code } : { outcome: 'unknown' };
    } catch (error) {
      if (!isConditionFailure(error)) throw error;
    }
    const existing = await this.client.send(
      new GetCommand({ TableName: this.tableName, Key: codeKey(codeHash), ConsistentRead: true }),
    );
    const code = strip(existing.Item);
    return code ? { outcome: 'replayed', code } : { outcome: 'unknown' };
  }

  async createSession(session: Session): Promise<boolean> {
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.tableName,
          Item: {
            ...sessionKey(session.sub, session.sessionId),
            entity: 'session',
            ...session,
            ttl: session.expiresAt + DAY,
          },
          // Fails on a revocation left behind by `revokeSession`, too.
          ConditionExpression: 'attribute_not_exists(PK)',
        }),
      );
      return true;
    } catch (error) {
      if (isConditionFailure(error)) return false;
      throw error;
    }
  }

  async getSession(sub: string, sessionId: string): Promise<Session | undefined> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: sessionKey(sub, sessionId),
        ConsistentRead: true,
      }),
    );
    // A revocation of a session that never started has no token hash: not a session.
    return typeof result.Item?.tokenHash === 'string' ? record<Session>(result.Item) : undefined;
  }

  async rotateSession(
    sub: string,
    sessionId: string,
    change: { from: string; to: string; now: number; expiresAt: number },
  ): Promise<boolean> {
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: sessionKey(sub, sessionId),
          UpdateExpression:
            'SET #tokenHash = :to, #lastUsedAt = :now, #expiresAt = :expiresAt, #ttl = :ttl',
          ConditionExpression: '#tokenHash = :from AND attribute_not_exists(#revokedAt)',
          ExpressionAttributeNames: {
            '#tokenHash': 'tokenHash',
            '#lastUsedAt': 'lastUsedAt',
            '#expiresAt': 'expiresAt',
            '#revokedAt': 'revokedAt',
            '#ttl': 'ttl',
          },
          ExpressionAttributeValues: {
            ':from': change.from,
            ':to': change.to,
            ':now': change.now,
            ':expiresAt': change.expiresAt,
            ':ttl': change.expiresAt + DAY,
          },
        }),
      );
      return true;
    } catch (error) {
      if (isConditionFailure(error)) return false;
      throw error;
    }
  }

  async revokeSession(
    sub: string,
    sessionId: string,
    reason: RevocationReason,
    now: number,
  ): Promise<void> {
    // An update, not a delete: the item stays as the record that this session
    // is over, and if the session does not exist yet this creates that record,
    // so `createSession` can never start it afterwards.
    await this.client.send(
      new UpdateCommand({
        TableName: this.tableName,
        Key: sessionKey(sub, sessionId),
        UpdateExpression:
          'SET #revokedAt = if_not_exists(#revokedAt, :now), ' +
          '#revokedReason = if_not_exists(#revokedReason, :reason), ' +
          '#entity = if_not_exists(#entity, :entity), #ttl = if_not_exists(#ttl, :ttl)',
        ExpressionAttributeNames: {
          '#revokedAt': 'revokedAt',
          '#revokedReason': 'revokedReason',
          '#entity': 'entity',
          '#ttl': 'ttl',
        },
        ExpressionAttributeValues: {
          ':now': now,
          ':reason': reason,
          ':entity': 'session',
          ':ttl': now + DAY,
        },
      }),
    );
  }
}
