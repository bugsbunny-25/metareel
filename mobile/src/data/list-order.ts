import type { components } from '@/api/schema';

type ListTitle = components['schemas']['UserListTitle'];

// Putting a list in another order for good ("Sort by"), and moving one title in it. The web's copy
// is app/src/lib/list-order.js.

export type ListSort = 'release' | 'title' | 'short' | 'rated' | 'added';
export const LIST_SORTS: [ListSort, string][] = [['release', 'Release date'], ['title', 'Title'], ['short', 'Shortest first'], ['rated', 'Best rated'], ['added', 'Date added']];
const last = Number.MAX_SAFE_INTEGER;
const BY: Record<ListSort, (a: ListTitle, b: ListTitle) => number> = {
  release: (a, b) => (a.release_date || '9999').localeCompare(b.release_date || '9999'),
  title: (a, b) => (a.title ?? '').localeCompare(b.title ?? ''),
  short: (a, b) => (a.runtime || last) - (b.runtime || last),
  rated: (a, b) => (b.imdb_rating ?? -1) - (a.imdb_rating ?? -1),
  added: (a, b) => a.added_at.localeCompare(b.added_at),
};
export const sortTitles = (titles: readonly ListTitle[], by: ListSort) => [...titles].sort(BY[by]);

/** The list with the title at `from` moved to `to`. */
export function moved<T>(titles: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || to >= titles.length) return titles;
  const out = [...titles];
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
}

/** "12 titles", "8 films" or "6 shows" when they are all one kind. */
export function countText(n: number, kind?: 'movie' | 'tv' | null): string {
  const word = kind === 'movie' ? 'film' : kind === 'tv' ? 'show' : 'title';
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** What a list says about itself: "12 titles · 9 seen · 25 h". */
export function listSummary(titles: readonly ListTitle[], hours: (min: number) => string): string {
  if (!titles.length) return '';
  const kinds = new Set(titles.map((t) => t.tmdb_kind));
  const minutes = titles.reduce((n, t) => n + (t.runtime ?? 0) * (t.tmdb_kind === 'movie' ? 1 : t.aired_episodes), 0);
  return [countText(titles.length, kinds.size === 1 ? titles[0].tmdb_kind : null), `${titles.filter((t) => t.seen).length} seen`, minutes ? hours(minutes) : ''].filter(Boolean).join(' · ');
}
