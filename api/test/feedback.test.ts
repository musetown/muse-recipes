import { describe, expect, it, vi } from 'vitest';
import type { Context, LambdaFunctionURLEvent, APIGatewayProxyEventV2 } from 'aws-lambda';
import { Feedback, feedbackInput } from '../src/product/feedback';
import { world, issuer } from './support/products';
import { createMcpHandler, PROTOCOL } from '../../mcp/src/handler';
import { createApiHandler } from '../src/handlers/templates';

const input = {
  type: 'bug',
  message: 'The install button does not respond.',
  context: { flow: 'install', page: '/start' },
};
type World = Awaited<ReturnType<typeof world>>;
function call(w: World, sub = 'other', scope = 'recipes:read') {
  return createMcpHandler({ ...w, issuer, log: vi.fn() })(
    {
      rawPath: '/mcp',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': PROTOCOL,
        ...(sub ? { authorization: `Bearer ${w.token(sub, 'mcp', scope)}` } : {}),
      },
      requestContext: { http: { method: 'POST', sourceIp: '192.0.2.20' } },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'submit_feedback', arguments: input },
      }),
    } as unknown as LambdaFunctionURLEvent,
    {} as Context,
  );
}
function api(w: World, path: string, sub: string, body?: unknown, query = '') {
  return createApiHandler({ ...w, issuer, log: vi.fn() })(
    {
      rawPath: path,
      rawQueryString: query,
      headers: { authorization: `Bearer ${w.token(sub, 'api', 'recipes:read')}` },
      requestContext: { http: { method: body ? 'POST' : 'GET', sourceIp: '192.0.2.21' } },
      ...(body ? { body: JSON.stringify(body) } : {}),
    } as unknown as APIGatewayProxyEventV2,
    {} as Context,
  );
}
describe('private Ohhana feedback', () => {
  it('requires a current sign-in and read scope, without requiring a username', async () => {
    const w = await world();
    w.put({ ...w.get('USER#other', 'PROFILE')!, username: undefined });
    expect((await call(w, '')).statusCode).toBe(401);
    expect((await call(w, 'other', 'recipes:create')).statusCode).toBe(403);
    const response = await call(w);
    expect(response.statusCode).toBe(200);
    expect(
      (JSON.parse(response.body!) as { result: { structuredContent: { feedback_id: string } } })
        .result.structuredContent.feedback_id,
    ).toMatch(/^[a-f0-9]{32}$/);
    w.put({ ...w.get('USER#other', 'PROFILE')!, deletedAt: '2026-12-10' });
    expect((await call(w)).statusCode).toBe(401);
  });
  it('validates bounded, allowlisted context and rejects common private data', () => {
    expect(feedbackInput(input)).toEqual(input);
    for (const value of [
      { ...input, type: 'template' },
      { ...input, template_id: 'example' },
      { ...input, message: 'short' },
      { ...input, message: 'x'.repeat(2001) },
      { ...input, message: 'Email person@example.com please' },
      { ...input, context: { page: 'https://ohhana.ai/start' } },
      { ...input, context: { flow: 'unknown' } },
      { ...input, context: { slot_answers: 'private' } },
    ])
      expect(() => feedbackInput(value)).toThrow();
  });
  it('atomically caps concurrent submissions at ten, then resets the next UTC day', async () => {
    const w = await world();
    const feedback = new Feedback(w.products);
    await expect(
      feedback.submit(w.principal('other'), { ...input, message: 'bad' }),
    ).rejects.toThrow();
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, () => feedback.submit(w.principal('other'), input)),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(10);
    expect(
      results
        .filter((r) => r.status === 'rejected')
        .map((r) => (r.reason as { status: number }).status),
    ).toEqual([429, 429]);
    expect(
      (await w.products.store.query('USER#other')).filter((r) => r.SK.startsWith('FEEDBACK#')),
    ).toHaveLength(10);
    await expect(feedback.submit(w.principal('creator'), input)).resolves.toHaveProperty(
      'feedback_id',
    );
    w.advance(1);
    await expect(feedback.submit(w.principal('other'), input)).resolves.toHaveProperty(
      'feedback_id',
    );
  });
  it('gates list and resolution on current admin role and retains an audit record', async () => {
    const w = await world();
    const feedback = new Feedback(w.products);
    const { feedback_id } = await feedback.submit(w.principal('other'), input);
    expect((await api(w, '/api/admin/feedback', 'creator')).statusCode).toBe(403);
    w.put({ ...w.get('USER#creator', 'PROFILE')!, role: 'admin' });
    const listed = await api(w, '/api/admin/feedback', 'creator');
    expect(listed.statusCode).toBe(200);
    expect((JSON.parse(listed.body!) as { feedback: unknown[] }).feedback).toMatchObject([
      { feedback_id, status: 'open', user: { username: 'other' } },
    ]);
    expect(listed.body).not.toContain('other@example.test');
    const resolution = { feedback_id, reporter_id: 'other' };
    expect((await api(w, '/api/admin/feedback/resolve', 'creator', resolution)).statusCode).toBe(
      200,
    );
    const row = w.get('USER#other', `FEEDBACK#${feedback_id}`)!;
    expect(row).toMatchObject({ status: 'resolved', resolvedBy: 'creator' });
    expect((await api(w, '/api/admin/feedback/resolve', 'creator', resolution)).statusCode).toBe(
      200,
    );
    expect(w.get('USER#other', `FEEDBACK#${feedback_id}`)).toEqual(row);
    expect(
      (await api(w, '/api/admin/feedback', 'creator', undefined, 'cursor=invalid')).statusCode,
    ).toBe(400);
    w.put({ ...w.get('USER#other', 'PROFILE')!, deletedAt: '2026-12-10' });
    expect(
      (
        JSON.parse((await api(w, '/api/admin/feedback', 'creator')).body!) as {
          feedback: unknown[];
        }
      ).feedback,
    ).toEqual([]);
    w.put({ ...w.get('USER#creator', 'PROFILE')!, role: 'user' });
    expect((await api(w, '/api/admin/feedback/resolve', 'creator', resolution)).statusCode).toBe(
      403,
    );
  });
});
