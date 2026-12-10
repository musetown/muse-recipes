import { describe, expect, it } from 'vitest';
import { legalPage } from '../site/legal';

describe('legal pages', () => {
  // Account data export was removed (2026-12-10); the pages must not promise it.
  it('point to account deletion and Report an issue, without promising an export', () => {
    for (const path of ['/privacy', '/terms'] as const) {
      const html = legalPage(path);
      expect(html).not.toMatch(/export/i);
      expect(html).toContain('href="/report"');
    }
    expect(legalPage('/privacy')).toContain(
      'You can delete your account in <a href="/account">Your Account</a>.',
    );
  });
});
