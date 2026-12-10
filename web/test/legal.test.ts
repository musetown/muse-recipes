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

  it('state one community license in plain words, and that Ohhana decides disputes', () => {
    const terms = legalPage('/terms');
    expect(terms).toContain('id="licence"');
    expect(terms).toContain('free for anyone to use, adapt, and share their own version of');
    expect(terms).toContain('CC BY 4.0');
    expect(terms).not.toContain('CC0');
    expect(terms).toContain(
      "Ohhana's decision on access to this service is final, subject to applicable law and the template license.",
    );
  });
});
