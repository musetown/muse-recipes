import { vi } from 'vitest';
import {
  GetCommand,
  QueryCommand,
  UpdateCommand,
  TransactWriteCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import { recipeSeed } from '../../seed/recipe';
import { DynamoCatalogStore } from '../../src/catalog/store';
import { Catalog } from '../../src/catalog/service';

export async function fixture() {
  const seed = await recipeSeed();
  const key = (PK: unknown, SK: unknown) => `${String(PK)}|${String(SK)}`;
  const items = new Map<string, Record<string, unknown>>();
  const put = <T extends { PK: string; SK: string }>(item: T) =>
    items.set(key(item.PK, item.SK), structuredClone(item));
  put(seed.metadata);
  put({ PK: `SHORT#${seed.metadata.shortId}`, SK: 'LOOKUP', slug: seed.metadata.slug });
  put(seed.version);
  let denied = false;
  const send = vi.fn((command: unknown) => {
    if (command instanceof GetCommand)
      return Promise.resolve({
        Item: items.get(key(command.input.Key?.PK, command.input.Key?.SK)),
      });
    if (command instanceof QueryCommand)
      return Promise.resolve({
        Items: [...items.values()].filter(
          (item) => item.GSI1PK === command.input.ExpressionAttributeValues?.[':published'],
        ),
      });
    if (command instanceof UpdateCommand || command instanceof TransactWriteCommand) {
      if (denied)
        return Promise.reject(
          Object.assign(new Error('throttled'), { name: 'ConditionalCheckFailedException' }),
        );
      return Promise.resolve({});
    }
    return Promise.reject(new Error('Unexpected database command'));
  });
  const store = new DynamoCatalogStore(
    { send } as unknown as DynamoDBDocumentClient,
    'test-catalog',
  );
  return {
    seed,
    items,
    put,
    send,
    store,
    catalog: new Catalog(store),
    deny: () => {
      denied = true;
    },
  };
}
