import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ago,
  moderationLabel,
  parseRoute,
  privateFileUrl,
  routePath,
  safeLink,
  type Moderation,
  type Route,
} from '../src/admin/model';

const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));

describe('admin console', () => {
  it('maps every console URL to a view and back', () => {
    const routes: Route[] = [
      { view: 'overview' },
      { view: 'users' },
      { view: 'user', id: '104200000000000000002' },
      { view: 'submissions' },
      { view: 'submission', slug: 'habit-garden', version: '1.0.0' },
    ];
    for (const route of routes) expect(parseRoute(routePath(route))).toEqual(route);
    for (const path of ['/', '/admin-console.html', '/nothing', '/users/a/b/c', '/%E0%A4%A'])
      expect(parseRoute(path)).toEqual({ view: 'overview' });
    expect(parseRoute('/submissions/only-slug')).toEqual({ view: 'submissions' });
    expect(parseRoute('/users/')).toEqual({ view: 'users' });
  });

  it('reads private review files through its own host, and drops unsafe URLs', () => {
    expect(privateFileUrl('https://ohhana.ai/delivery/abc.def')).toBe('/delivery/abc.def');
    expect(privateFileUrl('/delivery/abc')).toBe('/delivery/abc');
    expect(privateFileUrl('https://bucket.s3.us-west-1.amazonaws.com/k?X-Amz-Signature=1')).toBe(
      'https://bucket.s3.us-west-1.amazonaws.com/k?X-Amz-Signature=1',
    );
    for (const url of [
      'javascript:alert(1)',
      'http://ohhana.ai/delivery/x',
      '//evil.example/x',
      '',
    ])
      expect(privateFileUrl(url)).toBeNull();
    expect(safeLink('https://ohhana.ai/s/abc')).toBe('https://ohhana.ai/s/abc');
    for (const url of ['javascript:alert(1)', 'data:text/html,x', '//evil.example', null])
      expect(safeLink(url)).toBeNull();
  });

  it('describes an automated review in one line, whatever state it is in', () => {
    const report = (over: Partial<Moderation>): Moderation => ({
      status: 'complete',
      recommendation: 'accept',
      summary: '',
      findings: [],
      draft_feedback: '',
      model: 'm',
      generated_at: '2026-12-10T00:00:00Z',
      ...over,
    });
    expect(moderationLabel(null)).toBe('No automated review');
    expect(moderationLabel(undefined)).toBe('No automated review');
    expect(moderationLabel(report({ status: 'pending', recommendation: null }))).toBe(
      'Automated review pending',
    );
    expect(moderationLabel(report({ status: 'failed', recommendation: null }))).toBe(
      'Automated review failed',
    );
    expect(moderationLabel(report({}))).toBe('Recommends accepting');
    expect(moderationLabel(report({ recommendation: 'send_back' }))).toBe(
      'Recommends sending back',
    );
    expect(moderationLabel(report({ recommendation: 'reject' }))).toBe('Recommends rejecting');
  });

  it('tells recency in words', () => {
    const now = Date.parse('2026-12-10T12:00:00Z');
    expect(ago('2026-12-10T11:59:50Z', now)).toBe('just now');
    expect(ago('2026-12-10T11:15:00Z', now)).toBe('45m ago');
    expect(ago('2026-12-10T07:00:00Z', now)).toBe('5h ago');
    expect(ago('2026-12-07T12:00:00Z', now)).toBe('3d ago');
    expect(ago('not a date', now)).toBe('—');
    expect(ago(null, now)).toBe('—');
  });

  it('is a shell with no inline script or style, kept out of search engines', () => {
    const html = readFileSync(file('../admin-console.html'), 'utf8');
    expect(html).toContain('name="robots" content="noindex, nofollow"');
    expect(html).toContain('name="referrer" content="no-referrer"');
    expect(html).not.toMatch(/<style\b|\sstyle="|\son\w+="/);
    expect(html.match(/<script\b[^>]*>/g)).toEqual([
      '<script type="module" src="/src/admin/main.ts">',
    ]);
    // Text other people wrote is never parsed as HTML.
    for (const source of ['main.ts', 'dom.ts'])
      expect(readFileSync(file(`../src/admin/${source}`), 'utf8')).not.toMatch(
        /innerHTML|outerHTML|insertAdjacentHTML|document\.write/,
      );
  });

  it('keeps its demo data out of the production build', () => {
    const dist = file('../dist/static');
    if (!existsSync(dist)) return; // No build yet; CI builds after the tests.
    for (const name of readdirSync(dist).filter((n) => n.endsWith('.js')))
      expect(readFileSync(`${dist}/${name}`, 'utf8')).not.toMatch(/Habit Garden|Mira Okafor/);
  });
});
