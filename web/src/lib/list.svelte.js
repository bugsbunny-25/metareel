// Tables: when their rows move, and what they show while a filter, sort or page loads.
import { untrack } from 'svelte'
import { after, SKELETON_DELAY } from './delay.js'

/** A list whose rows changed more than this just swaps. */
export const MAX_CHANGES = 4

/** Compare two lists of ids: how many came or went. */
export function changes(before, ids) {
  const a = new Set(before), b = new Set(ids)
  return [...a].filter((id) => !b.has(id)).length + [...b].filter((id) => !a.has(id)).length
}

/** Whether going from `before` ({ ids, view } or null) to these rows plays: the same view, and few changes. */
export const plays = (before, ids, view) => !!before && before.view === view && changes(before.ids, ids) <= MAX_CHANGES

/**
 * ids(): the table's keys now; view(): a string that changes with the filter, sort or page, and
 * once the first rows are in. Pass `play` to the rows' transitions and `size` to use:easeHeight.
 */
export function listMotion(ids, view) {
  let last = null
  const now = $derived.by(() => {
    const [rows, v] = [ids(), view()]
    const play = plays(last, rows, v)
    last = { ids: rows, view: v }
    return { play, n: rows.length }
  })
  // Read on every change, whether or not a transition asks, so it compares with the list on screen.
  $effect.pre(() => void now)
  return {
    get play() { return { play: now.play } },
    get size() { return now },
  }
}

/**
 * One page of a server-side list. While another filter, sort or page loads, the rows on screen
 * stay, dimmed once it takes longer than 250 ms (class `stale`, in app.css); then they swap.
 */
export class PagedList {
  data = $state({ items: [], total: 0 })
  /** The query those rows belong to, or null before the first. */
  key = $state(null)
  /** When they arrived. */
  at = $state(null)
  loading = $state(false)
  error = $state('')
  stale = $state(false)

  /** Call it in an $effect and return what it returns; the same key again is a refresh. */
  load(key, fetch) {
    const old = untrack(() => this.key)
    this.loading = true
    if (key === old) this.stale = false
    const undim = old !== null && key !== old ? after(SKELETON_DELAY, () => (this.stale = true)) : () => {}
    let cancelled = false
    fetch().then(
      (d) => {
        if (cancelled) return
        undim()
        this.data = d
        this.key = key
        this.at = new Date()
        this.error = ''
        this.loading = this.stale = false
      },
      (e) => {
        if (cancelled) return
        this.error = e.message
        this.loading = false
      },
    )
    return () => {
      cancelled = true
      undim()
    }
  }
}
