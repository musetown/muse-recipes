import { describe, expect, it } from 'vitest';
import { selectCards, type SearchCard } from '../src/browse';
import { fixture } from '../site/catalog';
import { searchCard } from '../site/render';

const first = searchCard(fixture().entries[0]!);
// Synthetic ranking inputs are test-only; the published catalog contains no invented recipes.
const cards: SearchCard[] = [
  first,
  {
    slug: 'test-productivity',
    category: 'productivity',
    tags: ['work'],
    search: 'Work project plan',
    ranks: { popular: 2, rating: 1, newest: 2, updated: 1 },
  },
  {
    slug: 'test-fitness',
    category: 'fitness',
    tags: ['workout'],
    search: 'Gentle workout plan',
    ranks: { popular: 1, rating: 2, newest: 1, updated: 2 },
  },
];
const filters = { query: '', category: '', tag: '', sort: 'popular' };
const slugs = (input = {}) => selectCards(cards, { ...filters, ...input }).map((card) => card.slug);
describe('browse filtering, search and sort', () => {
  it('combines category, exact tag and case-insensitive search terms', () => {
    expect(slugs({ category: 'fitness', tag: 'strength', query: '  APARTMENT   gym ' })).toEqual([
      first.slug,
    ]);
    expect(slugs({ category: 'finance' })).toEqual([]);
    expect(slugs({ tag: 'work' })).toEqual(['test-productivity']);
    expect(slugs({ category: 'work' })).toEqual(['test-productivity']);
  });
  it('searches title, description, tags and spec headings, excluding master prompt', () => {
    for (const query of ['Apartment', 'date-aware', 'home-workout', 'Persistence', 'Reordering'])
      expect(slugs({ query })).toContain(first.slug);
    expect(slugs({ query: 'YOUR_GYM_AND_MACHINES' })).toEqual([]);
  });
  it('retains API global ordering for all four sorts, including hidden Bayesian scores', () => {
    expect(slugs()).toEqual([first.slug, 'test-fitness', 'test-productivity']);
    expect(slugs({ sort: 'rating' })).toEqual([first.slug, 'test-productivity', 'test-fitness']);
    expect(slugs({ sort: 'newest' })).toEqual([first.slug, 'test-fitness', 'test-productivity']);
    expect(slugs({ sort: 'updated' })).toEqual([first.slug, 'test-productivity', 'test-fitness']);
    expect(slugs({ query: 'plan', sort: 'rating' })).toEqual(['test-productivity', 'test-fitness']);
  });
  it('does not mutate the original cards and handles unknown sorts', () => {
    const original = structuredClone(cards);
    slugs({ sort: 'unknown' });
    expect(cards).toEqual(original);
  });
});
