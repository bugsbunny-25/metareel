import type { components } from '@/api/schema';

import { moviesSplit } from './collections';
import { useInCinemas, usePreferences, useWatchlist, useWatchlistInsights } from './queries';
import { useScope } from './scope';
import type { FilmRow, Filters } from './watchlist-filter';

type Film = NonNullable<components['schemas']['TrackedTitleState']>;
type Insights = components['schemas']['WatchlistInsights'];
export type WatchlistFilm = FilmRow & { film: Film };

/** The films on your watchlist that are out, with what the filters look at. */
export function filmRows(films: Film[], insights?: Insights, cinemas?: { tmdb_id?: string }[]): WatchlistFilm[] {
  const streaming = new Map<string, boolean>();
  for (const s of insights?.streaming_now ?? []) {
    if (s.tmdb_kind === 'movie' && s.tmdb_id) streaming.set(s.tmdb_id, !!s.on_my_services || !!streaming.get(s.tmdb_id));
  }
  const playing = new Set((cinemas ?? []).map((c) => c.tmdb_id));
  return films.map((film, i) => ({
    film,
    title: film.title ?? '',
    runtime: film.runtime ?? null,
    genres: film.genres ?? [],
    imdb: film.imdb_rating ?? null,
    release: film.release_date,
    added: i,
    streaming: streaming.has(film.tmdb_id ?? ''),
    mine: !!streaming.get(film.tmdb_id ?? ''),
    cinema: playing.has(film.tmdb_id),
  }));
}

/** The rows, and what the "where" filter needs, read only while it is used. */
export function useFilmRows(where: Filters['where'], today: string) {
  const list = useWatchlist();
  const prefs = usePreferences();
  const { country } = useScope({ country: prefs.data?.country, provider: prefs.data?.provider });
  const wantsServices = where === 'mine' || where === 'streaming';
  const insights = useWatchlistInsights(country, wantsServices, 'all');
  const cinemas = useInCinemas(where === 'cinema' ? country : '');
  const asked = wantsServices ? insights : where === 'cinema' ? cinemas : null;
  // Offline with nothing cached a query pauses instead of failing: an error to pull at.
  const stuck = !!asked && !asked.data && (asked.isError || asked.fetchStatus === 'paused');
  return {
    list,
    country,
    rows: filmRows(moviesSplit(list.data?.titles ?? [], today).toWatch, insights.data, cinemas.data?.items),
    /** Null until it is known. */
    hasServices: insights.data ? !!insights.data.my_services?.length : null,
    pending: !!asked && !asked.data && !stuck,
    stuck,
    refetch: () => Promise.all([list.refetch(), asked?.refetch()]),
  };
}
