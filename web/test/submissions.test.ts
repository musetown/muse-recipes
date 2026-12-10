import { describe, expect, it } from 'vitest';
import { submissionsList, type Template } from '../src/submissions';

const template: Template = {
  slug: 'example',
  share_url: 'https://ohhana.ai/s/N5_XMpYDRX6vG2ueFgBf7A',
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
    expect(html).toContain('href="https://ohhana.ai/s/N5_XMpYDRX6vG2ueFgBf7A"');
    expect(html).toContain('id="submit-0-1"');
    expect(html).not.toContain('id="submit-0-0"');
  });
  it('does not link drafts or deprecated submissions to a live template, or offer locked uploads', () => {
    for (const status of ['draft', 'in_review', 'deprecated', 'removed']) {
      const html = submissionsList([
        { ...template, status, share_url: null, locked: true, downloads: 0 },
      ]);
      expect(html).toContain('0 downloads · 3 uses');
      expect(html).not.toContain('View live template');
      expect(html).not.toContain('Share a revision');
      expect(html).not.toContain('>Submit<');
    }
    expect(submissionsList([])).toContain('No submissions yet.');
  });
  it('labels every visibility state and offers the share link only while live', () => {
    const url = 'https://ohhana.ai/s/N5_XMpYDRX6vG2ueFgBf7A';
    const cases: [string, string | null, string, string][] = [
      ['draft', null, 'Draft', 'Not shared yet'],
      ['unlisted', url, 'Unlisted · in review', 'You can start sharing it now'],
      [
        'changes_requested',
        url,
        'Unlisted · changes requested',
        'Still live for anyone with the link',
      ],
      ['listed', url, 'Listed', 'Listed on ohhana.ai'],
      ['taken_down', null, 'Taken down', 'The link no longer works'],
    ];
    for (const [visibility, share_url, pill, note] of cases) {
      const html = submissionsList([{ ...template, visibility, share_url }]);
      expect(html).toContain(`<span class="pill">${pill}</span>`);
      expect(html).toContain(note);
      expect(html.includes('View live template')).toBe(share_url !== null);
      expect(html.includes(`href="${url}"`)).toBe(share_url !== null);
    }
  });
});
