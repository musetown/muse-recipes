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
      sonnetModerator(),
    );
  }
  return products;
}
export const handler = () => runtimeProducts().purgeDue();
