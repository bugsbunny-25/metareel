// One row per title on your watchlist, with what metareel knows about it in your country, in the
// shape lib/watchlist-filter.js filters: the library's row plus the watchlist insights.
import { mergeServices } from './services.js'
import { libKey } from './library.svelte.js'

/** insights by title: { charting: its best chart place, services: merged, left: the latest departure } */
export function joinInsights(insights) {
  const out = new Map()
  const at = (t) => {
    const k = libKey(t.tmdb_kind, t.tmdb_id)
    return out.get(k) ?? out.set(k, { charting: null, offers: [], left: null }).get(k)
  }
  for (const c of insights?.charting ?? []) {
    const r = at(c)
    if (!r.charting || c.best_rank < r.charting.best_rank || (c.best_rank === r.charting.best_rank && c.ranked_on > r.charting.ranked_on)) r.charting = c
  }
  for (const s of insights?.streaming_now ?? []) at(s).offers.push(s)
  for (const l of insights?.recently_left ?? []) {
    const r = at(l)
    if (!r.left || l.observed_at > r.left.observed_at) r.left = l
  }
  for (const r of out.values()) r.services = mergeServices(r.offers)
  return out
}

/** titles: library rows on the watchlist. cinemas: Set of film ids playing now. */
export function watchlistRows(titles, joined, cinemas = new Set()) {
  return titles.map((t) => {
    const info = joined.get(libKey(t.tmdb_kind, t.tmdb_id))
    const services = info?.services ?? []
    return {
      t, kind: t.tmdb_kind, title: t.title, runtime: t.runtime ?? null, genres: t.genres ?? [], imdb: t.imdb_rating ?? null,
      release: t.release_date, added: t.watchlist_position ?? 1e9, services, streaming: services.length > 0, mine: services.some((s) => s.mine),
      cinema: t.tmdb_kind === 'movie' && cinemas.has(String(t.tmdb_id)), charting: info?.charting ?? null, left: info?.left ?? null,
    }
  })
}
