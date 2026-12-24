// The watchlist's filters (docs/design/app-spec.html, Watchlist filters). The rules are the same on
// the web, whose copy is app/src/lib/watchlist-filter.js: change both together. The phone filters
// films only, so the web's kind, chart and "left a service" filters aren't here.

export type Length = '' | '90' | '120' | 'long';
export type Place = '' | 'mine' | 'streaming' | 'cinema';
export type Imdb = '' | '6' | '7' | '8';
export type Sort = 'added' | 'short' | 'rated' | 'release' | 'earliest' | 'title';
export type Filters = { length: Length; genres: string[]; where: Place; imdb: Imdb };
export type FilterKey = keyof Filters;

export const LENGTHS: [Length, string][] = [['', 'Any length'], ['90', 'Under 90 min'], ['120', 'Under 2 h'], ['long', 'Over 2 h']];
export const PLACES: [Place, string][] = [['', 'Anywhere'], ['mine', 'On my services'], ['streaming', 'On any service'], ['cinema', 'In cinemas']];
export const IMDB: [Imdb, string][] = [['', 'Any rating'], ['6', 'IMDb 6+'], ['7', 'IMDb 7+'], ['8', 'IMDb 8+']];
export const SORTS: [Sort, string][] = [['added', 'Order added'], ['short', 'Shortest'], ['rated', 'Best rated'], ['release', 'Newest'], ['earliest', 'Oldest'], ['title', 'Title']];
export const NO_FILTERS: Filters = { length: '', genres: [], where: '', imdb: '' };

/** What the filters look at. */
export type FilmRow = {
  title: string;
  runtime: number | null;
  genres: string[];
  imdb: number | null;
  release?: string | null;
  added: number;
  streaming: boolean;
  mine: boolean;
  cinema: boolean;
};

const has = <T extends string>(table: [T, string][], v: unknown): T => (table.some(([id]) => id === v) ? (v as T) : ('' as T));

/** What was saved on this phone, made safe: an unknown value is no filter. */
export function savedChoice(json: string | null): { filters: Filters; sort: Sort } {
  let v: Record<string, unknown> = {};
  try {
    v = (JSON.parse(json ?? '{}') as Record<string, unknown>) ?? {};
  } catch {
    // Unreadable: none.
  }
  return {
    filters: {
      length: has(LENGTHS, v.length),
      genres: Array.isArray(v.genres) ? v.genres.filter((g): g is string => typeof g === 'string') : [],
      where: has(PLACES, v.where),
      imdb: has(IMDB, v.imdb),
    },
    sort: has(SORTS, v.sort) || 'added',
  };
}

// Each filter on its own: does a film pass?
const TESTS: Record<FilterKey, (t: FilmRow, f: Filters) => boolean> = {
  length: (t, f) => !f.length || (!!t.runtime && (f.length === 'long' ? t.runtime > 120 : t.runtime < Number(f.length))),
  genres: (t, f) => !f.genres.length || f.genres.some((g) => t.genres.includes(g)),
  where: (t, f) => !f.where || (f.where === 'mine' ? t.mine : f.where === 'cinema' ? t.cinema : t.streaming),
  imdb: (t, f) => !f.imdb || (t.imdb ?? 0) >= Number(f.imdb),
};
/** Out only because it isn't known. */
const UNKNOWN = { length: (t: FilmRow) => !t.runtime, imdb: (t: FilmRow) => t.imdb == null };
const KEYS: FilterKey[] = ['length', 'genres', 'where', 'imdb'];

export const isOn = (f: Filters, k: FilterKey) => f[k].length > 0;
export const activeKeys = (f: Filters) => KEYS.filter((k) => isOn(f, k));
export const without = (f: Filters, k: FilterKey): Filters => ({ ...f, [k]: NO_FILTERS[k] });
const passes = (t: FilmRow, f: Filters, keys = KEYS) => keys.every((k) => TESTS[k](t, f));

/** The films that pass, and how many are missing only because their length or rating isn't known. */
export function filterRows<R extends FilmRow>(rows: R[], f: Filters): { rows: R[]; unknown: { length?: number; imdb?: number } } {
  const unknown: { length?: number; imdb?: number } = {};
  for (const k of ['length', 'imdb'] as const) {
    if (!isOn(f, k)) continue;
    const others = KEYS.filter((x) => x !== k);
    const n = rows.filter((t) => UNKNOWN[k](t) && passes(t, f, others)).length;
    if (n) unknown[k] = n;
  }
  return { rows: rows.filter((t) => passes(t, f)), unknown };
}

/** With nothing left: the filter to drop first, the one that hides the most, or null. */
export function mostLimiting(rows: FilmRow[], f: Filters): { key: FilterKey; n: number } | null {
  let best: { key: FilterKey; n: number } | null = null;
  for (const k of activeKeys(f)) {
    const n = rows.filter((t) => passes(t, without(f, k))).length;
    if (n && (!best || n > best.n)) best = { key: k, n };
  }
  return best;
}

const last = Number.MAX_SAFE_INTEGER;
const BY: Record<Sort, (a: FilmRow, b: FilmRow) => number> = {
  added: (a, b) => a.added - b.added,
  short: (a, b) => (a.runtime || last) - (b.runtime || last),
  rated: (a, b) => (b.imdb ?? -1) - (a.imdb ?? -1),
  release: (a, b) => (b.release ?? '').localeCompare(a.release ?? ''),
  earliest: (a, b) => (a.release || '9').localeCompare(b.release || '9'),
  title: (a, b) => a.title.localeCompare(b.title),
};
export const sortRows = <R extends FilmRow>(rows: R[], sort: Sort): R[] => [...rows].sort((a, b) => BY[sort](a, b) || a.added - b.added);

/** The genres on these films, most common first. */
export function genresOf(rows: FilmRow[]): string[] {
  const n = new Map<string, number>();
  for (const t of rows) for (const g of t.genres) n.set(g, (n.get(g) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([g]) => g);
}

/** What a filter says on its chip. */
export function filterLabel(f: Filters, k: FilterKey): string {
  if (k === 'length') return LENGTHS.find(([v]) => v === f.length)![1];
  if (k === 'genres') return f.genres.length > 2 ? `${f.genres.length} genres` : f.genres.join(', ');
  if (k === 'where') return PLACES.find(([v]) => v === f.where)![1];
  return IMDB.find(([v]) => v === f.imdb)![1];
}

/** "2 more have no known length": the films a filter leaves out only because nobody knows. */
export function unknownText(u: { length?: number; imdb?: number }): string {
  const one = (n: number | undefined, what: string) => (n ? `${n} without a known ${what}` : '');
  return [one(u.length, 'length'), one(u.imdb, 'rating')].filter(Boolean).join(', ');
}
