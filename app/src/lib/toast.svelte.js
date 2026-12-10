// One-line confirmations ("Added to your watchlist"), announced to screen readers.
// Each one leaves after its time on screen; while the pointer or focus is on the stack, the
// clocks stop (holdToasts) and restart with the time that was left (releaseToasts).
import { onUserReset } from './user-state.js'

export const toasts = $state({ items: [] })

const SHOWN_MS = { ok: 3200, error: 6000 }
// id → { left: ms still to show, since: when the clock last started, timer }
const clocks = new Map()
let held = false

function start(id) {
  const c = clocks.get(id)
  c.since = Date.now()
  c.timer = setTimeout(() => dismiss(id), c.left)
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
  held = false
  toasts.items.splice(0)
})

let next = 1
export function toast(text, kind = 'ok') {
  const id = next++
  toasts.items.push({ id, text, kind })
  clocks.set(id, { left: SHOWN_MS[kind] ?? SHOWN_MS.ok, since: 0, timer: null })
  if (!held) start(id)
}

/** Stops every toast's clock (pointer or focus on the stack). */
export function holdToasts() {
  if (held) return
  held = true
  const now = Date.now()
  for (const c of clocks.values()) {
    clearTimeout(c.timer)
    c.timer = null
    c.left = Math.max(0, c.left - (now - c.since))
  }
}

/** Restarts the clocks with the time each toast had left. */
export function releaseToasts() {
  if (!held) return
  held = false
  for (const id of clocks.keys()) start(id)
}
