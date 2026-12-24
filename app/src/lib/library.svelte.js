// The signed-in user's titles, keyed "kind:tmdb_id" so chart rows can join them in O(1).
// Tracking responses are no-store, so this map is the only client-side copy; every
// write updates it from the server's reply.
//
// Watchlist and status writes are optimistic: the map shows the new state at once, the
// write is sent, and the reply replaces the guess. A failed write puts back the last state
// the server confirmed and rethrows, so the caller's error toast says what happened. Writes
// to one title are sent one after another, so a double tap can't arrive out of order.
import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import { api } from './api.js'
import { onUserReset, userGeneration } from './user-state.js'

export const libKey = (kind, id) => `${kind}:${id}`

/** A title's row after a reply to a state or watchlist write (null: it left the library). */
export function applyReply(prev, res) {
  const state = res?.state
  if (!state) return null
  return { ...(prev ?? {}), ...state, title: res.title?.title ?? prev?.title, poster_path: res.title?.poster_path ?? prev?.poster_path }
}

/**
 * A title's row once it leaves the watchlist: the server keeps it while it has watches or is a
 * favourite, and one with watches goes back to the status they give it. (A show may turn out
 * completed; toggleWatchlist re-reads it.)
 */
export function offWatchlist(prev) {
  if (!(prev?.watch_count > 0 || prev?.favorite)) return null
  return { ...prev, status: prev.watch_count > 0 ? (prev.tmdb_kind === 'tv' ? 'watching' : 'completed') : '', watchlist_position: null }
}

/** The row to show while an add to the watchlist is on its way. */
export function onWatchlist(prev, kind, id, meta = {}) {
  return { tmdb_kind: kind, tmdb_id: Number(id), title: meta.title, poster_path: meta.poster_path, ...(prev ?? {}), status: 'watchlist' }
}

/** An error that says the change was undone, keeping the original's status. */
const undone = (err, what) => Object.assign(new Error(`${(err.message || 'Something went wrong').replace(/\.$/, '')}. ${what}`), { status: err.status, cause: err })

class Library {
  byKey = new SvelteMap()
  loaded = $state(false)
  /** The first read failed (the shell says why); pages stop waiting for it. */
  failed = $state(false)
  /** Goes up when a watch has been logged in this tab, so a page that lists watches can read them again. */
  logged = $state(0)
  /** Keys with a write on its way, for a pending cue on the control. */
  pending = new SvelteSet()
  // Per key while writes are in flight: the latest write's number, the state the server
  // last confirmed, how many writes are out, and the tail of the send queue.
  #latest = new Map()
  #confirmed = new Map()
  #inflight = new Map()
  #queue = new Map()

  async load() {
    const gen = userGeneration()
    try {
      await this.#read(gen)
    } catch (err) {
      if (gen === userGeneration()) this.failed = !this.loaded
      throw err
    }
  }

  async #read(gen) {
    const all = []
    for (let offset = 0; ; ) {
      const page = await api.myTitles(offset)
      if (gen !== userGeneration()) return // signed out meanwhile: stop paging
      all.push(...page.titles)
      offset += page.titles.length
      if (!page.titles.length || offset >= page.total) break
    }
    const fresh = new Map(all.map((t) => [libKey(t.tmdb_kind, t.tmdb_id), t]))
    for (const key of [...this.byKey.keys()]) {
      if (!fresh.has(key) && !this.#inflight.get(key)) this.byKey.delete(key)
    }
    for (const [key, row] of fresh) {
      if (this.#inflight.get(key)) {
        // Don't overwrite an optimistic write in flight; seed its rollback baseline if it started pre-load.
        if (!this.loaded && this.#confirmed.get(key) === null) this.#confirmed.set(key, row)
        continue
      }
      this.byKey.set(key, row)
    }
    this.loaded = true
    this.failed = false
  }

  reset() {
    this.byKey.clear()
    this.pending.clear()
    this.#latest.clear()
    this.#confirmed.clear()
    this.#inflight.clear()
    this.#queue.clear()
    this.loaded = false
    this.failed = false
  }

  #put(key, row) {
    if (row) this.byKey.set(key, row)
    else this.byKey.delete(key)
  }

  #finish(key, gen) {
    if (gen !== userGeneration()) return
    const left = this.#inflight.get(key) - 1
    if (left > 0) this.#inflight.set(key, left)
    else {
      this.#inflight.delete(key)
      this.#confirmed.delete(key)
      this.#queue.delete(key)
      this.pending.delete(key)
    }
  }

  /**
   * Show guess(current) at once, send the write after any earlier one for this title, then
   * show settle(confirmed, reply). On failure, put back the confirmed state (unless a newer
   * write is showing its own guess) and rethrow.
   */
  async #optimistic(kind, id, guess, send, settle) {
    const key = libKey(kind, id)
    const gen = userGeneration()
    const n = (this.#latest.get(key) ?? 0) + 1
    this.#latest.set(key, n)
    if (!this.#inflight.get(key)) this.#confirmed.set(key, this.byKey.get(key) ?? null)
    this.#inflight.set(key, (this.#inflight.get(key) ?? 0) + 1)
    this.#put(key, guess(this.byKey.get(key) ?? null))
    this.pending.add(key)
    const run = (this.#queue.get(key) ?? Promise.resolve()).catch(() => {}).then(send)
    this.#queue.set(key, run)
    try {
      const res = await run
      if (gen !== userGeneration()) return res // signed out meanwhile: not this user's library
      const confirmed = settle(this.#confirmed.get(key) ?? null, res)
      this.#confirmed.set(key, confirmed)
      if (this.#latest.get(key) === n) this.#put(key, confirmed)
      return res
    } catch (err) {
      if (gen === userGeneration() && this.#latest.get(key) === n) this.#put(key, this.#confirmed.get(key) ?? null)
      throw err
    } finally {
      this.#finish(key, gen)
    }
  }

  get(kind, id) {
    return id ? this.byKey.get(libKey(kind, id)) ?? null : null
  }

  /** Titles you want or are in the middle of. */
  get active() {
    return [...this.byKey.values()].filter((t) => t.status === 'watchlist' || t.status === 'watching')
  }

  /**
   * Add a title to the watchlist, or take it off, showing the change at once. meta
   * ({ title, poster_path }) names a title the library doesn't hold yet. Resolves to
   * whether it is now on the watchlist.
   */
  async toggleWatchlist(kind, id, meta) {
    const on = this.get(kind, id)?.status === 'watchlist'
    try {
      if (on) await this.#optimistic(kind, id, offWatchlist, () => api.removeFromWatchlist(kind, id), (prev, res) => (res ? applyReply(prev, res) : offWatchlist(prev)))
      else await this.#optimistic(kind, id, (prev) => onWatchlist(prev, kind, id, meta), () => api.addToWatchlist(kind, id), applyReply)
    } catch (err) {
      throw undone(err, on ? 'It’s still on your watchlist.' : 'It wasn’t added to your watchlist.')
    }
    if (on && kind === 'tv' && this.get(kind, id)) this.refresh(kind, id).catch(() => {})
    return !on
  }

  /** Set status and/or favourite, showing it at once. meta as for toggleWatchlist. Returns the stored state. */
  async setState(kind, id, patch, { title, poster_path } = {}) {
    try {
      const res = await this.#optimistic(kind, id, (prev) => ({ tmdb_kind: kind, tmdb_id: Number(id), title, poster_path, ...(prev ?? {}), ...patch }), () => api.setTitle(kind, id, patch), applyReply)
      return res?.state ?? null
    } catch (err) {
      throw undone(err, 'Nothing was changed.')
    }
  }

  /** Clear status, favourite and note. Titles with watches stay (as "Watched"); others leave the library. */
  async clear(kind, id) {
    const key = libKey(kind, id)
    const gen = userGeneration()
    const n = (this.#latest.get(key) ?? 0) + 1
    this.#latest.set(key, n)
    if (!this.#inflight.get(key)) this.#confirmed.set(key, this.byKey.get(key) ?? null)
    this.#inflight.set(key, (this.#inflight.get(key) ?? 0) + 1)
    this.pending.add(key)
    const run = (this.#queue.get(key) ?? Promise.resolve()).catch(() => {}).then(() => api.clearTitle(kind, id))
    this.#queue.set(key, run)
    try {
      await run
      if (gen !== userGeneration()) return
      const prev = this.#confirmed.get(key) ?? null
      const cleared = prev?.watch_count > 0 ? { ...prev, status: '', favorite: false, watchlist_note: null, watchlist_position: null } : null
      this.#confirmed.set(key, cleared)
      if (this.#latest.get(key) === n) this.#put(key, cleared)
    } finally {
      this.#finish(key, gen)
    }
  }

  /** Re-read one title after a write that changes derived fields (rating, watch count). */
  async refresh(kind, id) {
    const gen = userGeneration()
    const res = await api.myTitle(kind, id)
    if (gen !== userGeneration()) return
    // A write on its way owns this row; its reply will settle it.
    if (this.#inflight.get(libKey(kind, id))) return
    const key = libKey(kind, id)
    this.#put(key, applyReply(this.byKey.get(key), res))
  }
}

export const library = new Library()
onUserReset(() => library.reset())
