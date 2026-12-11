import { afterAll, describe, expect, it, vi } from 'vitest';
import { Products } from '../src/product/service';
import {
  INPUT_LIMIT,
  MAX_ATTEMPTS,
  MODEL,
  pendingReview,
  sonnetModerator,
  type Moderator,
} from '../src/product/moderation';
import { ProductStore } from '../src/product/store';
const accept = {
  recommendation: 'accept' as const,
  summary: 'Looks complete. Yash should verify.',
  findings: [],
  draft_feedback: '',
};
import { cleanup } from '../../template-spec/cli/test/fixture';
import { bundle, world } from './support/products';
afterAll(cleanup);
describe('submission moderation', () => {
  it('stays pending without a key and does not call Anthropic', async () => {
    const request = vi.fn();
    expect(await sonnetModerator(() => Promise.resolve(undefined), request)({})).toMatchObject({
      status: 'pending',
    });
    expect(request).not.toHaveBeenCalled();
  });
  it('uses Sonnet and stores a structured recommendation', async () => {
    const report = {
      recommendation: 'send_back',
      summary: 'Needs changes. Contains private data.',
      findings: [{ severity: 'high', category: 'PII', message: 'Remove email.' }],
      draft_feedback: 'Remove the personal email.',
    };
    const request = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(report) }] })),
      );
    expect(
      await sonnetModerator(
        () => Promise.resolve('mock-key'),
        request,
      )({ 'prompt.txt': Buffer.from('example') }),
    ).toMatchObject({ status: 'complete', ...report });
    const options = request.mock.calls[0]![1] as RequestInit;
    expect((JSON.parse(options.body as string) as { model: string }).model).toBe(MODEL);
  });
  it('keeps API failures and malformed responses pending', async () => {
    for (const response of [
      new Response('', { status: 503 }),
      new Response(
        JSON.stringify({ content: [{ type: 'text', text: '{"recommendation":"accept"}' }] }),
      ),
    ]) {
      expect(
        await sonnetModerator(
          () => Promise.resolve('mock'),
          vi.fn().mockResolvedValue(response),
        )({}),
      ).toMatchObject({ status: 'pending' });
    }
  });
  it('holds a submission for a human and caps the UTC account quota', async () => {
    const w = await world();
    for (let i = 0; i < 6; i++) {
      const slug = `quota-example-${i}`;
      const bytes = bundle('creator', (m) => {
        m.id = `template:${slug}`;
        m.slug = slug;
      });
      await w.products.upload(w.principal('creator'), { bundle_base64: bytes.toString('base64') });
      const submission = w.products.submit(w.principal('creator'), {
        template_id: `template:${slug}`,
        version: '1.1.0',
      });
      if (i < 5) expect(await submission).toMatchObject({ status: 'in_review', share_url: null });
      else
        await expect(submission).rejects.toMatchObject({ status: 429, code: 'submission_limit' });
    }
    w.advance(1);
    expect(
      await w.products.submit(w.principal('creator'), {
        template_id: 'quota-example-5',
        version: '1.1.0',
      }),
    ).toMatchObject({ status: 'in_review' });
  });
  it('gives Sonnet room to think and asks for the report as schema-bound JSON', async () => {
    const request = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          stop_reason: 'end_turn',
          content: [
            { type: 'thinking', thinking: '' },
            { type: 'text', text: '```json\n' + JSON.stringify(accept) + '\n```' },
          ],
        }),
      ),
    );
    expect(await sonnetModerator(() => Promise.resolve('mock-key'), request)({})).toMatchObject({
      status: 'complete',
      recommendation: 'accept',
    });
    const body = JSON.parse((request.mock.calls[0]![1] as RequestInit).body as string) as {
      max_tokens: number;
      output_config: { effort: string; format: { type: string } };
    };
    // At 2000 the model's thinking used the whole budget and no report came back.
    expect(body.max_tokens).toBeGreaterThanOrEqual(16000);
    expect(body.output_config).toMatchObject({ effort: 'medium', format: { type: 'json_schema' } });
  });
  it('reports why a review did not finish: no key, thinking-only output, a refusal', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const reply = (stop_reason: string) =>
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ stop_reason, content: [] })));
    expect(
      await sonnetModerator(() => Promise.reject(new Error('ParameterNotFound')), vi.fn())({}),
    ).toMatchObject({ status: 'pending', reason: 'key_unavailable' });
    expect(
      await sonnetModerator(() => Promise.resolve('k'), reply('max_tokens'))({}),
    ).toMatchObject({ status: 'pending', reason: 'invalid_response' });
    expect(await sonnetModerator(() => Promise.resolve('k'), reply('refusal'))({})).toMatchObject({
      status: 'pending',
      reason: 'declined',
    });
    expect(warn.mock.calls.map((call) => String(call[0])).join('\n')).toMatch(
      /"reason":"key_unavailable".*\n.*"stop_reason":"max_tokens".*\n.*"reason":"declined"/,
    );
    warn.mockRestore();
  });
  it('trims a long template instead of refusing to review it', async () => {
    const request = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(accept) }] })),
      );
    expect(
      await sonnetModerator(
        () => Promise.resolve('k'),
        request,
      )({
        'template.md': Buffer.from('a'.repeat(INPUT_LIMIT * 2)),
        'prompt.txt': Buffer.from('short'),
      }),
    ).toMatchObject({ status: 'complete' });
    const sent = JSON.parse(
      (
        JSON.parse((request.mock.calls[0]![1] as RequestInit).body as string) as {
          messages: { content: string }[];
        }
      ).messages[0]!.content,
    ) as { name: string; text: string; truncated?: boolean; characters?: number }[];
    expect(sent[0]).toMatchObject({ truncated: true, characters: INPUT_LIMIT * 2 });
    expect(sent[0]!.text.length).toBeLessThan(INPUT_LIMIT);
    expect(sent[1]).toEqual({ name: 'prompt.txt', text: 'short' });
  });
  const submitted = async (moderate: Moderator) => {
    const w = await world();
    // The worker runs under its own role: version rows only.
    const worker = new Products(
      new ProductStore(w.scoped('moderation'), 'test'),
      w.assets,
      w.products.now,
      moderate,
    );
    await w.products.upload(w.principal('creator'), { bundle_base64: bundle().toString('base64') });
    expect(
      await w.products.submit(w.principal('creator'), {
        template_id: 'pocket-budget',
        version: '1.1.0',
      }),
    ).toMatchObject({ status: 'in_review', share_url: null });
    const report = async () =>
      (await w.products.reviewQueue(w.principal('reviewer'))).items[0]!.moderation;
    return { w, worker, report };
  };
  it('reviews a queued submission in the worker and never publishes on accept', async () => {
    const moderate = vi.fn<Moderator>(() =>
      Promise.resolve({ ...accept, status: 'complete', model: MODEL, generated_at: 'now' }),
    );
    const { w, worker, report } = await submitted(moderate);
    // Submitting does not wait for Sonnet: the report starts queued.
    expect(await report()).toMatchObject({ status: 'pending', reason: 'queued' });
    expect(await worker.moderatePending()).toMatchObject({ complete: 1 });
    expect(await report()).toMatchObject({
      status: 'complete',
      recommendation: 'accept',
      attempts: 1,
    });
    expect(w.get('TEMPLATE#pocket-budget', 'VERSION#1.1.0')).toMatchObject({
      status: 'in_review',
      GSI3PK: 'REVIEW#pending',
    });
    expect((await w.catalog.list({})).templates).toEqual([]);
    // A finished report is not reviewed again.
    expect(await worker.moderatePending()).toEqual({
      complete: 0,
      retry: 0,
      failed: 0,
      skipped: 0,
    });
    expect(moderate).toHaveBeenCalledTimes(1);
  });
  it('retries a failed review on later runs and gives up as failed, not pending', async () => {
    let healthy = false;
    const moderate: Moderator = () =>
      Promise.resolve(
        healthy
          ? { ...accept, status: 'complete', model: MODEL, generated_at: 'now' }
          : pendingReview('service_unavailable'),
      );
    const first = await submitted(moderate);
    expect(await first.worker.moderatePending()).toMatchObject({ retry: 1 });
    expect(await first.report()).toMatchObject({
      status: 'pending',
      reason: 'service_unavailable',
      attempts: 1,
    });
    // The attempt is held for five minutes so overlapping runs do not repeat it.
    expect(await first.worker.moderatePending()).toMatchObject({ skipped: 1, retry: 0 });
    first.w.advance(1);
    healthy = true;
    expect(await first.worker.moderatePending()).toMatchObject({ complete: 1 });
    expect(await first.report()).toMatchObject({ status: 'complete', attempts: 2 });

    healthy = false;
    const second = await submitted(moderate);
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      expect(await second.worker.moderatePending()).toMatchObject(
        attempt < MAX_ATTEMPTS ? { retry: 1 } : { failed: 1 },
      );
      second.w.advance(1);
    }
    expect(await second.report()).toMatchObject({
      status: 'failed',
      reason: 'service_unavailable',
      attempts: MAX_ATTEMPTS,
    });
    expect(await second.worker.moderatePending()).toEqual({
      complete: 0,
      retry: 0,
      failed: 0,
      skipped: 0,
    });
  });
  it('commits the quota atomically when submissions race for the fifth slot', async () => {
    const w = await world();
    w.put({ PK: 'USER#creator', SK: 'SUBMISSIONS#2026-12-09', count: 4 });
    for (const slug of ['race-one', 'race-two']) {
      const bytes = bundle('creator', (m) => {
        m.slug = slug;
        m.id = `template:${slug}`;
      });
      await w.products.upload(w.principal('creator'), { bundle_base64: bytes.toString('base64') });
    }
    const results = await Promise.allSettled(
      ['race-one', 'race-two'].map((slug) =>
        w.products.submit(w.principal('creator'), { template_id: slug, version: '1.1.0' }),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(w.get('USER#creator', 'SUBMISSIONS#2026-12-09')!.count).toBe(5);
    expect((await w.products.reviewQueue(w.principal('reviewer'))).items).toHaveLength(1);
  });
});
