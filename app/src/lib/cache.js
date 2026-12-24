// In-memory read cache for page loads, so a page you come back to paints its last result in
// the first frame and then refreshes quietly (stale-while-revalidate). Nothing is persisted:
// it lives as long as the tab, and is emptied when the user changes.
//
// Keys say whose data it is and everything that changes the result (country, service, date,
// tab, id):
//   pub:…  public data (charts, discover, title overviews)
//   me:…   anything that includes /me data. The server sends those responses no-store on
//          purpose, so they stay in this tab's memory only, and every /me write drops them all
//          (noteWrite, called by api.js), including the optimistic ticks and watchlist changes.
// A loader that is still running when a /me write starts or ends can't put its (possibly
// older) result into the cache: a write generation is checked as for the user.
//
// Values are stored as JSON and parsed again for every reader, so a page that changes its
// copy can't change what the next visit sees. Values must be plain JSON data.
import { untrack } from 'svelte'
import { createSubscriber } from 'svelte/reactivity'
import { onUserReset, userGeneration } from './user-state.js'

const MAX_ENTRIES = 60
/** Older entries are not shown first (they are still replaced by the refresh). */
const MAX_AGE = 30 * 60e3

const entries = new Map() // key -> { json, at }
let writes = 0

// The last value each `last` key showed, kept across /me writes: see cached.
const shown = new Map()

onUserReset(() => { entries.clear(); shown.clear() })

/** The cached value for key (a fresh copy), or undefined. */
export function peek(key, now = Date.now()) {
  const e = entries.get(key)
  if (!e) return undefined
  if (now - e.at > MAX_AGE) {
    entries.delete(key)
    return undefined
  }
  return JSON.parse(e.json)
}

/** The generations a loader reads before it awaits, for keep. */
export const generations = () => ({ user: userGeneration(), writes })

/**
 * Store value under key unless the user changed, or (for a me: key) a /me write started or
 * ended since gens was read. Returns the stored JSON, or undefined when it was not stored.
 */
export function keep(key, value, gens = generations()) {
  if (gens.user !== userGeneration()) return undefined
  if (key.startsWith('me:') && gens.writes !== writes) return undefined
  const json = JSON.stringify(value)
  entries.delete(key)
  entries.set(key, { json, at: Date.now() })
  while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value)
  return json
}

/** Everything kept under a prefix that is still fresh enough to show, latest first. */
export const loadedValues = (prefix) => [...entries.keys()].filter((k) => k.startsWith(prefix)).reverse().map((k) => peek(k)).filter((v) => v !== undefined)

/** Forget every entry whose key starts with prefix. */
export function drop(prefix) {
  for (const k of [...entries.keys()]) if (k.startsWith(prefix)) entries.delete(k)
}

/**
 * A /me write is starting or has ended (api.js calls this on both sides of every non-GET /me
 * request): every me: entry goes, and loaders already running can't put theirs back.
 */
export function noteWrite() {
  writes++
  drop('me:')
}

// Makes every page showing /me data read it again, after a change made from outside the page (Undo).
let reread = () => {}
const onReread = createSubscriber((update) => {
  reread = update
  return () => { reread = () => {} }
})
export const rereadMine = () => reread()

const MAX_STALE_RETRIES = 3

/**
 * Load key with fetch(signal), showing the cached value first. show(value, { cached }) is
 * called synchronously with the cached value when there is one, then with the fetched value
 * unless it is the same as the cached one. fail(err, { cached }) gets a fetch error (never
 * an abort); with cached true the page already shows the last value, which most pages keep.
 * With last, a page whose entry a /me write dropped first gets the value it last showed, as
 * { cached: true, stale: true }, so what changed can move from the old value to the new. That
 * value is known to be old: don't let the user act on it, and a failed read counts as uncached.
 * Returns a function that aborts the fetch (return it from the $effect).
 */
export function cached(key, fetch, { show: display, fail = () => {}, last = false }) {
  const me = key.startsWith('me:')
  if (me) onReread()
  const ctrl = new AbortController()
  const hit = peek(key)
  const had = hit !== undefined
  const show = (value, how) => {
    if (last && !how.stale) shown.set(key, JSON.stringify(value))
    display(value, how)
  }
  // Called inside the page's $effect: untracked, so what show reads doesn't become a dependency.
  if (had) untrack(() => show(hit, { cached: true }))
  else if (last && shown.has(key)) untrack(() => show(JSON.parse(shown.get(key)), { cached: true, stale: true }))
  const before = had ? JSON.stringify(hit) : undefined

  function run(attempt) {
    const gens = generations()
    fetch(ctrl.signal).then(
      (value) => {
        if (ctrl.signal.aborted || gens.user !== userGeneration()) return
        if (me && gens.writes !== writes) {
          // A /me write overlapped this read, so value may predate the write. Never overwrite
          // live state with it; re-read instead so a cold page still finishes loading.
          if (attempt < MAX_STALE_RETRIES) run(attempt + 1)
          else if (!had) show(value, { cached: false })
          return
        }
        const json = keep(key, value, gens) ?? JSON.stringify(value)
        if (json !== before) show(value, { cached: false })
      },
      (err) => {
        if (ctrl.signal.aborted || err?.name === 'AbortError' || gens.user !== userGeneration()) return
        if (me && gens.writes !== writes && attempt < MAX_STALE_RETRIES) {
          run(attempt + 1)
          return
        }
        fail(err, { cached: had })
      },
    )
  }

  run(0)
  return () => ctrl.abort()
}

/** For tests. */
export function clearCache() {
  entries.clear()
  shown.clear()
}
