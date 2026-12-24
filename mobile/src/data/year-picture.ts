import type { components } from '@/api/schema';

// What the picture of your year says (docs/design/app-spec.html, M14). Only what is listed here can be
// on it: never a price, a cinema or a place.

type Year = components['schemas']['StatsYear'];
type Kinded = { tmdb_kind?: string; tmdb_id?: string };
export type YearPicture = {
  hours: string;
  hoursLabel: string;
  numbers: { value: string; label: string }[];
  most: string | null;
  posters: string[];
};

const count = (n: number) => n.toLocaleString();

/** null for a year with nothing logged. */
export function yearPicture(y: Year | undefined, posterOf: (t: Kinded) => string | null | undefined): YearPicture | null {
  const t = y?.totals;
  if (!t?.watches) return null;
  const hours = Math.round(t.hours ?? 0);
  const top = y?.most_watched ?? [];
  // Shows and films in turn, starting with the most watched: a show's episodes would crowd every film out.
  const same = top.filter((x) => x.tmdb_kind === top[0].tmdb_kind);
  const other = top.filter((x) => x.tmdb_kind !== top[0].tmdb_kind);
  const turns = same.flatMap((x, i) => (other[i] ? [x, other[i]] : [x])).concat(other.slice(same.length));
  const numbers = [
    { n: t.movie_watches ?? 0, one: 'film', many: 'films' },
    { n: t.episode_watches ?? 0, one: 'episode', many: 'episodes' },
    { n: y?.streaks?.longest ?? 0, one: 'day streak', many: 'day streak' },
  ];
  return {
    hours: count(hours),
    hoursLabel: hours === 1 ? 'hour watched' : 'hours watched',
    numbers: numbers.filter((x) => x.n > 0).map((x) => ({ value: count(x.n), label: x.n === 1 ? x.one : x.many })),
    most: top[0]?.title ?? null,
    posters: [...new Set(turns.map(posterOf).filter((p): p is string => !!p))].slice(0, 4),
  };
}
