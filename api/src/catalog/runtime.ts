import { readImageIndex } from '../thumbnail/image-index';
import { runtimeProducts } from '../product/runtime';
import type { Version } from './model';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { Catalog } from './service';
import { DynamoCatalogStore } from './store';

let catalog: Catalog | undefined;
export function runtimeCatalog(): Catalog {
  if (catalog) return catalog;
  const table = process.env.TABLE_NAME;
  if (!table) throw new Error('TABLE_NAME is required');
  catalog = new Catalog(
    new DynamoCatalogStore(
      DynamoDBDocumentClient.from(new DynamoDBClient({})),
      table,
      async (key) =>
        JSON.parse((await runtimeProducts().assets.read(key)).toString('utf8')) as Pick<
          Version,
          'manifest' | 'masterPrompt'
        >,
    ),
    (prefix) => readImageIndex((key) => runtimeProducts().assets.read(key), prefix),
  );
  return catalog;
}
