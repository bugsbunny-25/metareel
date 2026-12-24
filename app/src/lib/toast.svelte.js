// One-line confirmations ("Added to your watchlist"), announced to screen readers.
// Each one leaves after its time on screen; while the pointer or focus is on the stack, the
// clocks stop (holdToasts) and restart with the time that was left (releaseToasts).
// One with `actions` has buttons; pressing any of them takes it away. A `sticky` one waits for that.
import { onUserReset } from './user-state.js'

export const toasts = $state({ items: [] })

const SHOWN_MS = { ok: 3200, error: 6000 }
// id → { left: ms still to show, since: when the clock last started, timer }
const clocks = new Map()
// Hold reasons ('pointer', 'focus', …): clocks resume only once every hold has cleared.
const holds = new Set()

function start(id) {
  const c = clocks.get(id)
  c.since = Date.now()
  c.timer = setTimeout(() => {
    dismiss(id)
    c.onpass?.()
  }, c.left)
}

function dismiss(id) {
  clocks.delete(id)
  const i = toasts.items.findIndex((t) => t.id === id)
  if (i >= 0) toasts.items.splice(i, 1)
}

// A confirmation can name the last user's titles.
onUserReset(() => {
  for (const c of clocks.values()) clearTimeout(c.timer)
  clocks.clear()
  holds.clear()
  toasts.items.splice(0)
})

let next = 1
/** actions: [{ label, run }]. ms: how long it shows. onpass: runs if its time ran out with nothing
 *  pressed. Returns its id, for dismissToast. */
export function toast(text, kind = 'ok', { actions = [], sticky = false, ms, onpass } = {}) {
  const id = next++
  toasts.items.push({ id, text, kind, actions })
  if (sticky) return id
  clocks.set(id, { left: ms ?? SHOWN_MS[kind] ?? SHOWN_MS.ok, since: 0, timer: null, onpass })
  if (!holds.size) start(id)
  return id
}

/** Takes a toast away before its time. */
export function dismissToast(id) {
  clearTimeout(clocks.get(id)?.timer)
  dismiss(id)
}

/** Stops every toast's clock (pointer or focus on the stack). */
export function holdToasts(reason = 'manual') {
  const was = holds.size > 0
  holds.add(reason)
  if (was) return
  const now = Date.now()
  for (const c of clocks.values()) {
    clearTimeout(c.timer)
    c.timer = null
    c.left = Math.max(0, c.left - (now - c.since))
  }
}

/** Restarts the clocks once every hold (pointer and focus) has released. */
export function releaseToasts(reason = 'manual') {
  if (!holds.delete(reason) || holds.size > 0) return
  for (const id of clocks.keys()) start(id)
}
