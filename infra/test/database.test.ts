import { describe, expect, it } from 'vitest';
import { only, synthesize } from './app';

const { main } = synthesize();
const table = only(main, 'AWS::DynamoDB::Table');

const keys = (hash: string, range: string) => [
  { AttributeName: hash, KeyType: 'HASH' },
  { AttributeName: range, KeyType: 'RANGE' },
];

// DESIGN.md §3.5.
describe('Database', () => {
  it('is one on-demand table named muse-recipes-prod, keyed PK / SK', () => {
    expect(table.Properties).toMatchObject({
      TableName: 'muse-recipes-prod',
      BillingMode: 'PAY_PER_REQUEST',
      KeySchema: keys('PK', 'SK'),
    });
    expect(table.Properties).not.toHaveProperty('ProvisionedThroughput');
  });

  it('has point-in-time recovery and deletion protection on, and survives stack deletion', () => {
    expect(table.Properties).toMatchObject({
      PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
      DeletionProtectionEnabled: true,
    });
    expect(table.DeletionPolicy).toBe('Retain');
    expect(table.UpdateReplacePolicy).toBe('Retain');
  });

  it('has the three indexes, each with its own string keys and every attribute projected', () => {
    expect(table.Properties.GlobalSecondaryIndexes).toEqual(
      ['GSI1', 'GSI2', 'GSI3'].map((IndexName) => ({
        IndexName,
        KeySchema: keys(`${IndexName}PK`, `${IndexName}SK`),
        Projection: { ProjectionType: 'ALL' },
      })),
    );
    expect(table.Properties.AttributeDefinitions).toEqual(
      ['PK', 'SK', 'GSI1PK', 'GSI1SK', 'GSI2PK', 'GSI2SK', 'GSI3PK', 'GSI3SK'].map(
        (AttributeName) => ({ AttributeName, AttributeType: 'S' }),
      ),
    );
  });

  it('expires items on their ttl attribute', () => {
    expect(table.Properties.TimeToLiveSpecification).toEqual({
      AttributeName: 'ttl',
      Enabled: true,
    });
  });
});
