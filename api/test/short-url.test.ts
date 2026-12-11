import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  ScanCommand,
  TransactWriteCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventV2, Context } from 'aws-lambda';
import { cleanup } from '../../template-spec/cli/test/fixture';
import { createApiHandler } from '../src/handlers/templates';
import { backfillShortIds } from '../src/catalog/backfill-short-ids';
import { newShortId, SHORT_ID, shortKey } from '../src/catalog/short-id';
import { bundle, checks, database, issuer, world } from './support/products';
import { fixture } from './support/catalog';
afterAll(cleanup);
const context = { awsRequestId: 'short-url-test' } as Context;
const request = (path: string, method = 'GET') =>
  ({
    rawPath: path,
    rawQueryString: '',
    headers: {},
    requestContext: { http: { method, sourceIp: '192.0.2.4' } },
  }) as APIGatewayProxyEventV2;

describe('permanent template short URLs', () => {
  it('serves anonymous unlisted links with canonical metadata and keeps the old scheme unsupported', async () => {
    const w = await world();
    await w.products.upload(w.principal('creator'), { bundle_base64: bundle().toString('base64') });
    const m = w.get('TEMPLATE#pocket-budget', 'METADATA')!;
    expect(SHORT_ID.test(String(m.shortId))).toBe(true);
    expect(w.get(shortKey(String(m.shortId)), 'LOOKUP')?.slug).toBe('pocket-budget');
    const result = await w.products.submit(w.principal('creator'), {
      template_id: 'pocket-budget',
      version: '1.1.0',
    });
    expect(result.share_url).toBeNull();
    await w.products.review(w.principal('reviewer'), {
      template_id: 'pocket-budget',
      version: '1.1.0',
      decision: 'approve',
      checklist: checks,
    });
    // Preserve coverage of legacy unlisted short links after explicit human acceptance.
    w.put({ ...w.get(m.PK, 'METADATA')!, listing: 'pending', GSI1PK: 'STATUS#unlisted' });
    const api = createApiHandler({
      ...w,
      issuer,
      log: vi.fn(),
      pageAssets: () => Promise.resolve(''),
    });
    const path = `/s/${String(m.shortId)}`;
    const page = await api(request(path), context);
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain(`<link rel="canonical" href="${issuer}${path}"`);
    expect(page.body).toContain(`<meta property="og:url" content="${issuer}${path}"`);
    expect(page.body).toContain(`help me use this template: ${issuer}${path}</pre>`);
    expect(page.body).toContain('<meta name="robots" content="noindex"');
    expect(page.body).not.toContain('/recipe/');
    expect(await api(request(path, 'HEAD'), context)).toEqual({ ...page, body: '' });
    const old = await api(request('/recipe/pocket-budget'), context);
    expect(old.statusCode).toBe(404);
    expect(old.headers).not.toHaveProperty('location');
    expect((await w.catalog.list({})).templates).toEqual([]);
    const revised = bundle('creator', (m) => {
      m.version = '1.2.0';
      m.changelog.unshift({ ...m.changelog[0]!, version: '1.2.0' });
    });
    await w.products.upload(
      w.principal('creator'),
      { template_id: 'pocket-budget', bundle_base64: revised.toString('base64') },
      true,
    );
    expect(w.get('TEMPLATE#pocket-budget', 'METADATA')?.shortId).toBe(m.shortId);
    expect((await w.products.myTemplates(w.principal('creator'))).templates[0]?.share_url).toBe(
      `${issuer}/s/${String(m.shortId)}`,
    );
  });

  it('keeps the existing read throttle on short pages', async () => {
    const f = await fixture();
    f.deny();
    const api = createApiHandler({
      catalog: f.catalog,
      issuer,
      guard: () => {
        throw new Error('anonymous');
      },
      log: vi.fn(),
      pageAssets: () => Promise.resolve(''),
    });
    const result = await api(request(`/s/${f.seed.metadata.shortId}`), context);
    expect(result.statusCode).toBe(429);
    expect(Number(result.headers?.['retry-after'])).toBeGreaterThan(0);
  });

  it('backfills all states across pages, preserves metadata, and is idempotent', async () => {
    const db = database();
    const states = ['draft', 'published', 'removed', 'deprecated'];
    states.forEach((status, i) =>
      db.put({
        PK: `TEMPLATE#test-${i}`,
        SK: 'METADATA',
        slug: `test-${i}`,
        status,
        listing: 'pending',
        rev: 3,
        title: 'Preserve me',
      }),
    );
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof ScanCommand) {
        const start = command.input.ExclusiveStartKey ? 2 : 0;
        return {
          Items: states
            .slice(start, start + 2)
            .map((_, n) => ({ PK: `TEMPLATE#test-${start + n}`, SK: 'METADATA' })),
          ...(start === 0 ? { LastEvaluatedKey: { PK: 'TEMPLATE#test-1', SK: 'METADATA' } } : {}),
        };
      }
      return db.client.send(command as Parameters<typeof db.client.send>[0]);
    });
    const client = { send } as unknown as DynamoDBDocumentClient;
    expect(await backfillShortIds(client, 'test')).toBe(4);
    const ids = states.map((status, i) => {
      const row = db.get(`TEMPLATE#test-${i}`, 'METADATA')!;
      expect(row).toMatchObject({ status, listing: 'pending', rev: 4, title: 'Preserve me' });
      expect(SHORT_ID.test(String(row.shortId))).toBe(true);
      expect(db.get(shortKey(String(row.shortId)), 'LOOKUP')?.slug).toBe(row.slug);
      return row.shortId;
    });
    expect(new Set(ids).size).toBe(4);
    expect(await backfillShortIds(client, 'test')).toBe(0);
    expect(states.map((_, i) => db.get(`TEMPLATE#test-${i}`, 'METADATA')?.shortId)).toEqual(ids);
  });

  it('retries a conflicting metadata write and reserves every ID uniquely', async () => {
    const db = database();
    db.put({ PK: 'TEMPLATE#one', SK: 'METADATA', slug: 'one' });
    let conflict = true;
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof ScanCommand)
        return { Items: [{ PK: 'TEMPLATE#one', SK: 'METADATA' }] };
      if (command instanceof TransactWriteCommand && conflict) {
        conflict = false;
        db.put({
          PK: 'TEMPLATE#one',
          SK: 'METADATA',
          slug: 'one',
          rev: 1,
          title: 'Concurrent edit',
        });
        throw Object.assign(new Error('conflict'), { name: 'TransactionCanceledException' });
      }
      return db.client.send(command as Parameters<typeof db.client.send>[0]);
    });
    expect(await backfillShortIds({ send } as unknown as DynamoDBDocumentClient, 'test')).toBe(1);
    expect(db.get('TEMPLATE#one', 'METADATA')?.title).toBe('Concurrent edit');
    const id = newShortId();
    const item = { PK: shortKey(id), SK: 'LOOKUP', slug: 'one' };
    db.put(item);
    await expect(
      db.client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: 'test',
                Item: { ...item, slug: 'two' },
                ConditionExpression: 'attribute_not_exists(PK)',
              },
            },
          ],
        }),
      ),
    ).rejects.toThrow();
    expect(db.get(shortKey(id), 'LOOKUP')?.slug).toBe('one');
  });
});
