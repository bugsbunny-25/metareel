// Moves focus to the new page's heading after a route change, so keyboard and screen-reader
// users start at the top of the page they opened instead of on a link that is gone (focus
// would fall back to <body>) or still in the nav. Pages render their <h1> when their data
// arrives, so this waits for it (briefly). It never scrolls: scroll.js decides the position.

const GIVE_UP_MS = 3000
let pending = null

const editable = (el) => !!el?.closest?.('input, textarea, select, [contenteditable="true"]')

/**
 * Focus the first h1 in root (default <main>) once it exists. Skipped when a dialog is open or
 * you are typing, and abandoned if focus moves into the page on its own meanwhile.
 */
export function focusHeading(doc = document, { selector = 'main h1' } = {}) {
  pending?.()
  const start = doc.activeElement
  let observer = null
  let timer = null
  const stop = () => {
    observer?.disconnect()
    clearTimeout(timer)
    if (pending === stop) pending = null
  }
  pending = stop
  const attempt = () => {
    const h = doc.querySelector(selector)
    if (!h) return false
    stop()
    const now = doc.activeElement
    if (doc.querySelector('dialog[open]') || editable(now)) return true
    if (now !== start && now !== doc.body && doc.querySelector('main')?.contains(now)) return true
    if (!h.hasAttribute('tabindex')) h.setAttribute('tabindex', '-1')
    h.focus({ preventScroll: true })
    return true
  }
  if (attempt()) return
  const root = doc.querySelector('main') ?? doc.body
  observer = new MutationObserver(attempt)
  observer.observe(root, { childList: true, subtree: true })
  timer = setTimeout(stop, GIVE_UP_MS)
}
