// One-line confirmations ("Added to your watchlist"), announced to screen readers.
import { onUserReset } from './user-state.js'

export const toasts = $state({ items: [] })
// A confirmation can name the last user's titles.
onUserReset(() => toasts.items.splice(0))

let next = 1
export function toast(text, kind = 'ok') {
  const id = next++
  toasts.items.push({ id, text, kind })
  setTimeout(() => {
    const i = toasts.items.findIndex((t) => t.id === id)
    if (i >= 0) toasts.items.splice(i, 1)
  }, kind === 'error' ? 6000 : 3200)
}
