// Title prefetch on hover dwell. Resting the pointer on a title link for DWELL_MS starts the
// title's overview (the public /titles/tmdb/{kind}/{id}, the slowest part of the page: on a
// title metareel hasn't fetched yet it waits for TMDB), so a click usually finds it under way
// or done. Only that one public request: the page's /me requests stay with the page, so
// nothing user-specific is held outside the read cache's invalidation (lib/cache.js).
//
// Not prefetched: a title whose page is already in the read cache (it paints at once anyway),
// one prefetched in the last minute, and nothing at all on Save-Data. A sweep across a grid
// fires nothing: the timer restarts on each link and only a pause starts a request.
import { onUserReset } from './user-state.js'

/** How long the pointer must rest on a link before its data is fetched, in ms. */
export const DWELL_MS = 150
/** How long a prefetched overview is offered to the page. */
export const PREFETCH_TTL = 60e3
const MAX = 20

/** The read-cache key of a title page (Title.svelte), so a cached page isn't prefetched. */
export const titleKey = (kind, id, country) => `me:title:${kind}:${id}:${country}`
/** The read-cache key of a title's overview alone (artwork, ratings) on other pages. */
export const overviewKey = (kind, id, country) => `pub:overview:${kind}:${id}:${country}`

/**
 * A dwell timer: enter(key) starts it for key (entering the same key again keeps it running,
 * another key restarts it), leave() stops it. fire(key) runs once the pointer has rested ms.
 */
export function hoverDwell(fire, ms = DWELL_MS) {
  let current = null
  let timer = null
  const leave = () => {
    clearTimeout(timer)
    timer = null
    current = null
  }
  return {
    enter(key) {
      if (key === current) return
      leave()
      current = key
      timer = setTimeout(() => {
        timer = null
        fire(key)
      }, ms)
    },
    leave,
  }
}

const overviews = new Map() // "kind:id" -> { promise, at }
onUserReset(() => overviews.clear())

/** Start load() (the overview request) for kind/id unless one started in the last PREFETCH_TTL. Returns whether it started. */
export function prefetchOverview(kind, id, load, now = Date.now()) {
  const k = `${kind}:${id}`
  const e = overviews.get(k)
  if (e && now - e.at < PREFETCH_TTL) return false
  const promise = load()
  promise.catch((err) => {
    if (overviews.get(k)?.promise === promise) {
      // A 404 means metareel has no catalogue entry: keep the cooldown without offering the
      // rejected promise so re-hovering an uncatalogued library title doesn't repeat 404s.
      if (err?.status === 404) overviews.set(k, { promise: null, at: now })
      else overviews.delete(k) // a transient failure is not offered; the page asks again
    }
  })
  overviews.delete(k)
  overviews.set(k, { promise, at: now })
  while (overviews.size > MAX) overviews.delete(overviews.keys().next().value)
  return true
}

/** The prefetched overview for kind/id (a promise), once, if it is recent; else undefined. */
export function takeOverview(kind, id, now = Date.now()) {
  const k = `${kind}:${id}`
  const e = overviews.get(k)
  if (!e || !e.promise) return undefined
  overviews.delete(k)
  return now - e.at < PREFETCH_TTL ? e.promise : undefined
}

/** For tests. */
export function clearPrefetch() {
  overviews.clear()
}
