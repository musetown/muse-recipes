export const categories: Record<string, string> = {
  fitness: 'Fitness & Training',
  productivity: 'Productivity',
  finance: 'Finance & Money',
  cooking: 'Cooking',
  home: 'Home & Life',
  learning: 'Learning',
  health: 'Health & Habits',
  travel: 'Travel',
  social: 'Social & Events',
  other: 'Other',
};
export interface SearchCard {
  slug: string;
  category: string;
  tags: string[];
  search: string;
  ranks: Record<string, number>;
}
export interface Filters {
  query: string;
  category: string;
  tag: string;
  sort: string;
}
export function selectCards(cards: SearchCard[], filters: Filters): SearchCard[] {
  const category = filters.category === 'work' ? 'productivity' : filters.category;
  const terms = filters.query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return cards
    .filter(
      (card) =>
        (!category || card.category === category) &&
        (!filters.tag || card.tags.includes(filters.tag)) &&
        terms.every((term) => card.search.toLocaleLowerCase().includes(term)),
    )
    .sort(
      (a, b) =>
        (a.ranks[filters.sort] ?? a.ranks.popular ?? 0) -
          (b.ranks[filters.sort] ?? b.ranks.popular ?? 0) || a.slug.localeCompare(b.slug),
    );
}
