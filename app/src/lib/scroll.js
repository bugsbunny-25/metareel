// Scroll position per history entry, so Back (and Forward, and a reload) returns to where you
// were. The hash router's hashchange fires after the old entry is left, so positions are
// recorded as you scroll, under the id of the entry on screen (router.svelte.js), not read at
// the moment you leave. They are kept for the tab's session (sessionStorage), like history.
//
// Restoring waits for the page to be tall enough: a page painted from the read cache
// (cache.js) is there in the first frame; one that still has to load is scrolled as its
// content arrives. It gives up after a few seconds, and as soon as you scroll, tap or type.

const KEY = 'metareel.scroll'
const MAX_ENTRIES = 200
const GIVE_UP_MS = 4000

/** entry id -> scrollY */
const positions = new Map()
let current = null
let restoring = null // { stop }

function load(storage) {
  try {
    const saved = JSON.parse(storage?.getItem(KEY) ?? '[]')
    if (Array.isArray(saved)) for (const [id, y] of saved) if (typeof id === 'string' && Number.isFinite(y)) positions.set(id, y)
  } catch {
    // unreadable or blocked storage: start empty
  }
}

function save(storage) {
  try {
    storage?.setItem(KEY, JSON.stringify([...positions].slice(-MAX_ENTRIES)))
  } catch {
    // full or blocked storage: positions still work for this page's life
  }
}

/** The saved position of an entry, if any. */
export const savedPosition = (id) => positions.get(id)

/** Record y as the position of the entry on screen (the scroll listener calls this). */
export function record(y) {
  if (current === null || restoring) return
  positions.delete(current)
  positions.set(current, y)
  if (positions.size > MAX_ENTRIES) positions.delete(positions.keys().next().value)
}

/** The entry on screen changed: later scrolls belong to it. Stops a restore in progress. */
export function enter(id) {
  restoring?.stop()
  current = id
}

/**
 * Scroll to y now, or as soon as the page is tall enough. win is the window (a stand-in in
 * tests). Resolves to true when y was reached, false when it gave up or was interrupted.
 */
export function restore(y, win = window) {
  restoring?.stop()
  const id = current
  const doc = win.document.documentElement
  return new Promise((resolve) => {
    let done = false
    let observer = null
    let timer = null
    const input = () => finish(false)
    const EVENTS = ['wheel', 'touchstart', 'keydown', 'pointerdown']
    function finish(reached) {
      if (done) return
      done = true
      observer?.disconnect()
      win.clearTimeout(timer)
      for (const t of EVENTS) win.removeEventListener(t, input, true)
      if (restoring === handle) restoring = null
      resolve(reached)
    }
    const handle = { stop: () => finish(false) }
    restoring = handle
    function attempt() {
      const max = doc.scrollHeight - win.innerHeight
      win.scrollTo({ top: Math.min(y, Math.max(0, max)), behavior: 'instant' })
      if (max >= y || y <= 0) finish(true)
    }
    for (const t of EVENTS) win.addEventListener(t, input, { capture: true, passive: true })
    timer = win.setTimeout(() => finish(false), GIVE_UP_MS)
    if (typeof win.ResizeObserver === 'function') {
      observer = new win.ResizeObserver(attempt)
      observer.observe(win.document.body)
    }
    attempt()
  }).then((reached) => {
    if (current === id) record(win.scrollY) // not if another page took over meanwhile
    return reached
  })
}

/** Start recording (once, at startup). Returns a function that stops it (tests). */
export function startRecording(win = window) {
  load(win.sessionStorage)
  if ('scrollRestoration' in win.history) win.history.scrollRestoration = 'manual'
  // Recorded on every scroll event (a Map write, cheap): browsers already send at most one a frame.
  const onScroll = () => record(win.scrollY)
  const onHide = () => save(win.sessionStorage)
  win.addEventListener('scroll', onScroll, { passive: true })
  win.addEventListener('pagehide', onHide)
  return () => {
    win.removeEventListener('scroll', onScroll)
    win.removeEventListener('pagehide', onHide)
  }
}

/** For tests. */
export function resetScroll() {
  restoring?.stop()
  positions.clear()
  current = null
}
