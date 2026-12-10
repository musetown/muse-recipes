import { describe, expect, it } from 'vitest';
import { submissionsList, type Template } from '../src/submissions';

const template: Template = {
  slug: 'example',
  title: '<Example>',
  status: 'published',
  current_version: '1.0.0',
  locked: false,
  downloads: null,
  installs: 3,
  versions: [
    { version: '1.0.0', status: 'published', submitted_at: '2026-12-09T12:00:00Z' },
    { version: '1.1.0', status: 'draft', submitted_at: null },
  ],
  feedback: [
    {
      version: '1.0.0',
      decision: 'request_changes',
      reviewer: 'Reviewer',
      at: '2026-12-09T13:00:00Z',
      reason: null,
      note: '<script>note</script>',
      comments: [{ file: 'prompt.txt', line: 2, text: '<img src=x>' }],
    },
  ],
};

describe('creator submissions', () => {
  it('shows real version dates, feedback and distinct downloads/uses without fabricating missing values', () => {
    const html = submissionsList([template]);
    expect(html).toContain('Downloads not recorded yet · 3 uses');
    expect(html).not.toContain('0 downloads');
    expect(html).toContain('datetime="2026-12-09T12:00:00Z"');
    expect(html).toContain('Not submitted');
    expect(html).toContain('v1.1.0 · draft');
    expect(html).toContain('Review feedback · v1.0.0 · request changes');
    expect(html).toContain('prompt.txt:2');
    expect(html).toContain('&lt;script&gt;note&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x&gt;');
    expect(html).not.toMatch(/<script|<img/);
    expect(html).toContain('href="/recipe/example"');
    expect(html).toContain('id="submit-0-1"');
    expect(html).not.toContain('id="submit-0-0"');
  });
  it('does not link drafts or deprecated submissions to a live template, or offer locked uploads', () => {
    for (const status of ['draft', 'in_review', 'deprecated', 'removed']) {
      const html = submissionsList([{ ...template, status, locked: true, downloads: 0 }]);
      expect(html).toContain('0 downloads · 3 uses');
      expect(html).not.toContain('View live template');
      expect(html).not.toContain('Upload a revision');
      expect(html).not.toContain('Send for review');
    }
    expect(submissionsList([])).toContain('No submissions yet.');
  });
});
