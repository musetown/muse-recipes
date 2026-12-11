import { describe, expect, it } from 'vitest';
import { ratingLine } from '../src/rating-line';

describe('rating line', () => {
  it('says the average and count, the count alone until an average is published, or that there are none', () => {
    expect(ratingLine({ count: 0, average: null })).toBe('No ratings yet');
    expect(ratingLine({ count: 1, average: null })).toBe('1 rating');
    expect(ratingLine({ count: 2, average: null })).toBe('2 ratings');
    expect(ratingLine({ count: 2, average: 4.8 })).toBe('2 ratings');
    expect(ratingLine({ count: 12, average: 4.56 })).toBe('4.6 · 12 ratings');
    expect(ratingLine({ count: 3, average: 5 })).toBe('5.0 · 3 ratings');
  });
});
