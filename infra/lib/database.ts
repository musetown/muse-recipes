import { RemovalPolicy, aws_dynamodb as dynamodb } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { TABLE_NAME } from './config';

/**
 * The index key attributes. Items choose which indexes they appear in by
 * carrying that index's keys (a sparse index), so a draft never shows up in
 * browse simply because it has no `GSI1PK`.
 *
 * | Index | Partition key      | Sort key               | Query                         |
 * | ----- | ------------------ | ---------------------- | ----------------------------- |
 * | GSI1  | `STATUS#published` | `<category>#<created>` | browse, by category, newest   |
 * | GSI2  | `OWNER#<sub>`      | `<updatedAt>`          | my templates                  |
 * | GSI3  | `REVIEW#pending`   | `<submittedAt>`        | review queue, oldest first    |
 */
export const GLOBAL_SECONDARY_INDEXES = ['GSI1', 'GSI2', 'GSI3'] as const;

/** Item attribute holding an epoch-seconds expiry, for rate-limit counters (DESIGN.md §3.8). */
export const TTL_ATTRIBUTE = 'ttl';

/** The single table (DESIGN.md §3.5): on-demand, point-in-time recovery on, deletion protection on. */
export class Database extends Construct {
  readonly table: dynamodb.Table;

  constructor(scope: Construct, id: string) {
    super(scope, id);

    const string = dynamodb.AttributeType.STRING;

    this.table = new dynamodb.Table(this, 'Table', {
      tableName: TABLE_NAME,
      partitionKey: { name: 'PK', type: string },
      sortKey: { name: 'SK', type: string },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      deletionProtection: true,
      timeToLiveAttribute: TTL_ATTRIBUTE,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    for (const indexName of GLOBAL_SECONDARY_INDEXES) {
      this.table.addGlobalSecondaryIndex({
        indexName,
        partitionKey: { name: `${indexName}PK`, type: string },
        sortKey: { name: `${indexName}SK`, type: string },
        projectionType: dynamodb.ProjectionType.ALL,
      });
    }
  }
}
