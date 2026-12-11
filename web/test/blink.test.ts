import { describe, expect, it } from 'vitest';
import { nextBlink } from '../src/blink';
import { renderPage } from '../site/render';
import { fixture } from '../site/catalog';

describe('deer blink', () => {
  it('waits a few seconds between blinks, never on a fixed beat', () => {
    expect(nextBlink(() => 0)).toEqual({ wait: 2400, double: true });
    expect(nextBlink(() => 0.999).wait).toBeLessThanOrEqual(7000);
    expect(nextBlink(() => 0.5)).toEqual({ wait: 3550, double: false });
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const waits = Array.from({ length: 40 }, () => nextBlink(random).wait);
    expect(new Set(waits).size).toBeGreaterThan(30);
    for (const wait of waits) expect(wait).toBeGreaterThanOrEqual(2400);
  });
  it('puts one decorative deer with two eyes in the Create section of home and at the top of Create', () => {
    const home = renderPage('/', fixture());
    const create = home.slice(
      home.indexOf('<section class="home-create"'),
      home.indexOf('</main>'),
    );
    expect(create.match(/data-blink/g)).toHaveLength(1);
    expect(create.match(/class="deer-eye"/g)).toHaveLength(2);
    expect(create).toContain('<div class="home-create-mark" aria-hidden="true">');
    const page = renderPage('/create', fixture());
    expect(page.match(/data-blink/g)).toHaveLength(1);
    expect(page).toContain('<div class="create-mark" aria-hidden="true">');
    expect(renderPage('/browse', fixture())).not.toContain('data-blink');
  });
});
