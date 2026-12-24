import type { QueryClient } from '@tanstack/react-query';

// Artwork for an empty page (docs/design/app-spec.html, M11): only what the app has already loaded.

type Row = { kind?: string | null; tmdb_kind?: string | null; poster_path?: string | null; poster_url?: string | null; title?: string | null };
export type LoadedPoster = { path: string; title: string };

/** Where to look, best first: what's popular, then your own titles. `kind` is what a row is when it doesn't say. */
const SOURCES: { key: readonly unknown[]; kind?: 'movie' | 'tv' }[] = [
  { key: ['top10', 'movies'], kind: 'movie' },
  { key: ['top10', 'tv-shows'], kind: 'tv' },
  { key: ['in-cinemas'], kind: 'movie' },
  { key: ['trending'] },
  { key: ['new-on-service'] },
  { key: ['hidden-gems'] },
  { key: ['library'] },
];

const rowsOf = (data: unknown): Row[] => {
  if (!data || typeof data !== 'object') return [];
  const d = data as { items?: unknown; titles?: unknown; results?: unknown };
  const list = d.items ?? d.titles ?? d.results;
  return Array.isArray(list) ? (list as Row[]) : [];
};
const kindOf = (k?: string | null) => (k == null ? undefined : k.startsWith('tv') ? 'tv' : 'movie');

/** Up to `count` different posters from the query cache. Asks the server for nothing. */
export function loadedPosters(client: QueryClient, kind?: 'movie' | 'tv', count = 3): LoadedPoster[] {
  const out = new Map<string, LoadedPoster>();
  for (const s of SOURCES) {
    if (kind && s.kind && s.kind !== kind) continue;
    for (const [, data] of client.getQueriesData({ queryKey: s.key })) {
      for (const r of rowsOf(data)) {
        const path = r.poster_path || r.poster_url;
        const is = kindOf(r.tmdb_kind ?? r.kind) ?? s.kind;
        if (!path || (kind && is !== kind) || out.has(path)) continue;
        out.set(path, { path, title: r.title ?? '' });
        if (out.size === count) return [...out.values()];
      }
    }
  }
  return [...out.values()];
}
