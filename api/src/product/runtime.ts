import { sonnetModerator } from './moderation';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { ProductStore } from './store';
import { S3Assets } from './assets';
import { Products } from './service';
let products: Products | undefined;
export function runtimeProducts() {
  if (!products) {
    if (!process.env.TABLE_NAME || !process.env.ASSETS_BUCKET)
      throw new Error('Product storage configuration missing');
    products = new Products(
      new ProductStore(
        DynamoDBDocumentClient.from(new DynamoDBClient({}), {
          marshallOptions: { removeUndefinedValues: true },
        }),
        process.env.TABLE_NAME,
      ),
      new S3Assets(new S3Client({}), process.env.ASSETS_BUCKET),
      () => new Date(),
    );
  }
  return products;
}
/** The moderation worker alone holds the Anthropic key and calls Sonnet. */
let moderator: Products | undefined;
export function runtimeModerator() {
  if (!moderator) {
    if (!process.env.TABLE_NAME || !process.env.ASSETS_BUCKET)
      throw new Error('Product storage configuration missing');
    moderator = new Products(
      new ProductStore(
        DynamoDBDocumentClient.from(new DynamoDBClient({}), {
          marshallOptions: { removeUndefinedValues: true },
        }),
        process.env.TABLE_NAME,
      ),
      new S3Assets(new S3Client({}), process.env.ASSETS_BUCKET),
      () => new Date(),
      sonnetModerator(),
    );
  }
  return moderator;
}
export const handler = () => runtimeProducts().purgeDue();
