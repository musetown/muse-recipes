import { createHash } from 'node:crypto';
import { resize } from '../../src/thumbnail/resize';
import { generateBundleImages } from '../../src/thumbnail/bundle-images';
import { readImageIndex } from '../../src/thumbnail/image-index';
import { unpack } from '@muse-recipes/template-spec/archive';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
  UpdateCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import { createGuard, type Principal } from '@muse-recipes/auth/guard';
import { TABLE_PARTITIONS, type TableRole } from '@muse-recipes/auth/config';
import { DynamoAuthStore } from '../../../auth/src/lib/dynamo-store';
import { signJwt, JWT_TYPES } from '../../../auth/src/lib/jwt';
import { makeBundle } from '../../../template-spec/cli/test/fixture';
import { pack } from '@muse-recipes/template-spec/archive';
import type { Manifest } from '@muse-recipes/template-spec/types';
import { Products, creatorId, REVIEW_CHECKS } from '../../src/product/service';
import { ProductStore, type Row } from '../../src/product/store';
import type { Assets } from '../../src/product/assets';
import { Catalog } from '../../src/catalog/service';
import { DynamoCatalogStore } from '../../src/catalog/store';
import type { Version } from '../../src/catalog/model';
// Reuse identical pixel transforms across test fixtures; worker tests exercise real resizing.
const resized = new Map<string, ReturnType<typeof resize>>();
const cachedResize: typeof resize = (bytes, type, widths) => {
  const key = createHash('sha256').update(bytes).update(JSON.stringify(widths)).digest('hex');
  if (!resized.has(key)) resized.set(key, resize(bytes, type, widths));
  return resized.get(key)!;
};
export const issuer = 'https://ohhana.ai';
export const signingKey = 'test-only-signing-key-for-m5-not-a-secret';
export const checks = Object.fromEntries(REVIEW_CHECKS.map((key) => [key, true]));
export function bundle(
  sub = 'creator',
  change?: (m: Manifest) => void,
  drift = false,
  before?: (dir: string) => void,
) {
  const dir = makeBundle({
    manifest: (m) => {
      m.author.muse_account_id = creatorId(sub);
      m.author.display_name = `@${sub}`;
      change?.(m);
    },
    ...(before ? { before } : {}),
    ...(drift
      ? {
          after: (dir: string) =>
            writeFileSync(
              join(dir, 'prompt.txt'),
              readFileSync(join(dir, 'prompt.txt'), 'utf8') + '\n{{UNDECLARED_SLOT}}',
            ),
        }
      : {}),
  });
  return pack(
    Object.fromEntries(
      readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile())
        .map((f) => [
          join(f.parentPath, f.name).slice(dir.length + 1),
          readFileSync(join(f.parentPath, f.name)),
        ]),
    ),
  );
}
/** A small DynamoDB command emulator: transactions validate every condition before applying any mutation. */
export function database() {
  const items = new Map<string, Row>();
  const key = (row: Record<string, unknown>) => `${String(row.PK)}|${String(row.SK)}`;
  const put = (row: Row) => items.set(key(row), structuredClone(row));
  const get = (PK: string, SK: string) => structuredClone(items.get(key({ PK, SK })));
  const condition = (
    expression: string | undefined,
    old: Row | undefined,
    values: Record<string, unknown> = {},
  ) => {
    if (!expression) return true;
    if (expression === 'attribute_not_exists(PK)') return !old;
    if (expression === 'attribute_exists(PK) AND attribute_not_exists(rev)')
      return !!old && old.rev === undefined;
    if (expression === 'rev = :rev') return old?.rev === values[':rev'];
    if (
      expression ===
      'attribute_exists(PK) AND attribute_not_exists(deletedAt) AND attribute_not_exists(username)'
    )
      return !!old && old.deletedAt === undefined && old.username === undefined;
    if (expression === 'attribute_exists(PK) AND attribute_not_exists(deletedAt)')
      return !!old && old.deletedAt === undefined;
    if (expression === 'attribute_not_exists(#count) OR #count < :limit')
      return !old || Number(old.count) < Number(values[':limit']);
    throw new Error(`Unhandled condition: ${expression}`);
  };
  const update = (input: UpdateCommand['input']) => {
    const values = input.ExpressionAttributeValues!;
    const old = items.get(key(input.Key!));
    if (!condition(input.ConditionExpression, old, values))
      throw Object.assign(new Error('conditional failure'), {
        name: 'ConditionalCheckFailedException',
      });
    let next: Row;
    if (input.UpdateExpression?.startsWith('SET #entity')) {
      next = {
        ...input.Key,
        ...old,
        entity: values[':entity'],
        sub: values[':sub'],
        name: values[':name'],
        email: values[':email'],
        role: old?.role ?? values[':role'],
        createdAt: old?.createdAt ?? values[':at'],
        lastSeenAt: values[':at'],
      } as Row;
    } else if (input.UpdateExpression?.startsWith('SET #ttl')) {
      next = {
        ...input.Key,
        ...old,
        ttl: values[':ttl'],
        count: Number(old?.count ?? 0) + 1,
      } as Row;
    } else if (input.UpdateExpression === 'SET username = :username, usernameClaimedAt = :at') {
      next = { ...old!, username: values[':username'], usernameClaimedAt: values[':at'] };
    } else if (input.UpdateExpression === 'SET deletedAt = :at, purgeAt = :purge') {
      next = { ...old!, deletedAt: values[':at'], purgeAt: values[':purge'] };
    } else throw new Error(`Unhandled update: ${input.UpdateExpression}`);
    put(next);
    return { Attributes: next };
  };
  const send = (command: unknown) =>
    Promise.resolve().then(() => {
      if (command instanceof GetCommand)
        return { Item: structuredClone(items.get(key(command.input.Key!))) };
      if (command instanceof QueryCommand) {
        const index = command.input.IndexName;
        const value: unknown = Object.values(command.input.ExpressionAttributeValues!)[0];
        return {
          Items: structuredClone(
            [...items.values()].filter((row) => row[index ? `${index}PK` : 'PK'] === value),
          ),
        };
      }
      if (command instanceof ScanCommand) {
        const values = Object.entries(command.input.ExpressionAttributeValues ?? {});
        return {
          Items: structuredClone(
            [...items.values()].filter((row) =>
              values.some(([name, value]) =>
                name.startsWith(':k') ? row.SK === value : row.SK.startsWith(String(value)),
              ),
            ),
          ),
        };
      }
      if (command instanceof UpdateCommand) return update(command.input);
      if (command instanceof PutCommand) {
        if (!condition(command.input.ConditionExpression, items.get(key(command.input.Item!))))
          throw Object.assign(new Error('exists'), { name: 'ConditionalCheckFailedException' });
        put(command.input.Item as Row);
        return {};
      }
      if (command instanceof TransactWriteCommand) {
        for (const item of command.input.TransactItems!) {
          const action = item.Put ?? item.Delete ?? item.ConditionCheck ?? item.Update!;
          const row = 'Item' in action ? action.Item! : action.Key!;
          if (
            !condition(
              action.ConditionExpression,
              items.get(key(row)),
              action.ExpressionAttributeValues,
            )
          )
            throw Object.assign(new Error('conflict'), { name: 'TransactionCanceledException' });
        }
        for (const item of command.input.TransactItems!) {
          if (item.Put) put(item.Put.Item as Row);
          if (item.Delete) items.delete(key(item.Delete.Key!));
          if (item.Update) update(item.Update);
        }
        return {};
      }
      throw new Error('Unhandled command');
    });
  /**
   * The client as one Lambda's IAM role sees the table: keys outside the role's
   * `dynamodb:LeadingKeys` families are AccessDenied, as in production.
   */
  const scoped = (role: TableRole) => {
    const families: readonly string[] = TABLE_PARTITIONS[role];
    const allow = (PK: unknown) => {
      if (!families.some((family) => String(PK).startsWith(family)))
        throw Object.assign(new Error(`${role} role may not access ${String(PK)}`), {
          name: 'AccessDeniedException',
        });
    };
    const scopedSend = (command: unknown) =>
      Promise.resolve().then(() => {
        if (command instanceof PutCommand) allow(command.input.Item!.PK);
        if (command instanceof UpdateCommand) allow(command.input.Key!.PK);
        if (command instanceof TransactWriteCommand)
          for (const item of command.input.TransactItems!) {
            const action = item.Put ?? item.Delete ?? item.ConditionCheck ?? item.Update!;
            allow('Item' in action ? action.Item!.PK : action.Key!.PK);
          }
        // The purge role's base-table reads share its write statement's key condition.
        const scopedReads = role === 'purge' || role === 'moderation';
        if (scopedReads && command instanceof GetCommand) allow(command.input.Key!.PK);
        if (scopedReads && command instanceof QueryCommand && !command.input.IndexName)
          allow(Object.values(command.input.ExpressionAttributeValues!)[0]);
        return send(command);
      });
    return { send: scopedSend } as unknown as DynamoDBDocumentClient;
  };
  return { items, put, get, scoped, client: { send } as unknown as DynamoDBDocumentClient };
}
export async function world() {
  const db = database();
  let time = new Date('2026-12-09T12:00:00Z');
  const now = () => time;
  const objects = new Map<string, Buffer>();
  const assets: Assets = {
    read: (key) => {
      const bytes = objects.get(key);
      if (!bytes) throw new Error(`Missing object ${key}`);
      return Promise.resolve(bytes);
    },
    write: async (key, bytes) => {
      objects.set(key, Buffer.from(bytes));
      // Emulate the S3 bundle notification in the local storage fixture.
      if (/\/bundle\.oh$/.test(key)) {
        const prefix = key.slice(0, key.lastIndexOf('/') + 1);
        await generateBundleImages(
          unpack(Buffer.from(bytes)),
          (path, image) => {
            objects.set(`${prefix}${path}`, image);
            return Promise.resolve();
          },
          cachedResize,
        );
      }
    },
    upload: (key) =>
      Promise.resolve({
        url: 'https://uploads.example.test/',
        fields: { key, 'Content-Type': 'application/zip' },
      }),
    download: (key) => Promise.resolve(`https://private.example.test/${key}?expires=900`),
    erase: (prefix) => {
      for (const key of objects.keys()) if (key.startsWith(prefix)) objects.delete(key);
      return Promise.resolve();
    },
  };
  const auth = new DynamoAuthStore(db.client, 'test');
  for (const sub of ['creator', 'other', 'reviewer']) {
    await auth.signInUser(
      {
        sub,
        name: sub === 'reviewer' ? 'Test Reviewer' : 'Example Creator',
        email: `${sub}@example.test`,
      },
      now(),
    );
    const profile = db.get(`USER#${sub}`, 'PROFILE')!;
    db.put({ ...profile, username: sub, ...(sub === 'reviewer' ? { role: 'reviewer' } : {}) });
    db.put({ PK: `USERNAME#${sub}`, SK: 'CLAIM', username: sub, sub, rev: 1 });
    await auth.createSession({
      sub,
      sessionId: 'session',
      clientId: 'test',
      audience: `${issuer}/mcp`,
      scope: 'recipes:read recipes:create',
      tokenHash: 'test-hash',
      refreshProofHash: 'test-proof',
      authTime: 1,
      createdAt: 1,
      lastUsedAt: 1,
      expiresAt: Math.floor(now().getTime() / 1000) + 3600,
    });
  }
  // Product code runs under the API role's table scope; the account purge under its own.
  const products = new Products(new ProductStore(db.scoped('api'), 'test'), assets, now);
  const purger = new Products(new ProductStore(db.scoped('purge'), 'test'), assets, now);
  const catalog = new Catalog(
    new DynamoCatalogStore(
      db.scoped('api'),
      'test',
      async (key) =>
        JSON.parse((await assets.read(key)).toString()) as {
          manifest: Version['manifest'];
          masterPrompt: string;
        },
    ),
    (prefix) => readImageIndex((key) => assets.read(key), prefix),
  );
  const guard = () =>
    createGuard({ issuer, signingKey: () => Promise.resolve(signingKey), now, current: auth });
  const token = (sub: string, audience = 'api', scope = 'recipes:read recipes:create') =>
    signJwt(
      {
        sub,
        role: sub === 'reviewer' ? 'reviewer' : 'user',
        sid: 'session',
        client_id: 'test',
        scope,
        iss: issuer,
        aud: `${issuer}/${audience}`,
        iat: Math.floor(now().getTime() / 1000),
        exp: Math.floor(now().getTime() / 1000) + 3600,
      },
      { key: signingKey, type: JWT_TYPES.access },
    );
  const principal = (sub: string): Principal => ({
    sub,
    role: sub === 'reviewer' ? 'reviewer' : 'user',
    sessionId: 'session',
    clientId: 'test',
    scopes: ['recipes:read', 'recipes:create'],
    expiresAt: 9999999999,
  });
  return {
    ...db,
    products,
    purger,
    catalog,
    assets,
    objects,
    auth,
    guard,
    token,
    principal,
    advance: (days: number) => {
      time = new Date(time.getTime() + days * 86400000);
    },
  };
}
