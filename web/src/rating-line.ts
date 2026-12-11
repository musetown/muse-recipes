/**
 * One line for a template's rating, shared by the page as built and the page
 * after a visitor rates. An average is shown only once there are enough
 * ratings to mean something; until then the count stands alone.
 */
export const MIN_RATINGS_FOR_AVERAGE = 3;
export function ratingLine(rating: { count: number; average: number | null }): string {
  if (!rating.count) return 'No ratings yet';
  const count = `${rating.count} ${rating.count === 1 ? 'rating' : 'ratings'}`;
  return rating.average === null || rating.count < MIN_RATINGS_FOR_AVERAGE
    ? count
    : `${rating.average.toFixed(1)} · ${count}`;
}
