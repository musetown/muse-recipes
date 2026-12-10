import { afterAll, describe, expect, it, vi } from 'vitest';
import { Products } from '../src/product/service';
import { sonnetModerator, MODEL } from '../src/product/moderation';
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
  it('never publishes even when Sonnet recommends accept', async () => {
    const w = await world();
    const products = new Products(w.products.store, w.assets, w.products.now, () =>
      Promise.resolve({
        status: 'complete',
        recommendation: 'accept',
        model: MODEL,
        summary: 'Looks complete. Yash should verify.',
        findings: [],
        draft_feedback: '',
        generated_at: new Date().toISOString(),
      }),
    );
    await products.upload(w.principal('creator'), { bundle_base64: bundle().toString('base64') });
    expect(
      await products.submit(w.principal('creator'), {
        template_id: 'pocket-budget',
        version: '1.1.0',
      }),
    ).toMatchObject({ status: 'in_review', share_url: null });
    expect(
      (await products.reviewQueue(w.principal('reviewer'))).items[0]!.moderation,
    ).toMatchObject({ status: 'complete', recommendation: 'accept' });
    expect((await w.catalog.list({})).templates).toEqual([]);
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
