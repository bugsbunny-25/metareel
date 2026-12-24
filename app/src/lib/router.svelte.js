import { enter } from './scroll.js'

// Minimal hash router. Routes look like "#/titles?q=foo&page=2"; the query
// string holds page state (filters, sort, paging, open drawer) so it survives
// reloads, works with back/forward and can be shared as a link.

function parse() {
  const raw = window.location.hash.replace(/^#/, '') || '/'
  const [path, qs = ''] = raw.split('?')
  return { path: path || '/', query: Object.fromEntries(new URLSearchParams(qs)) }
}

// Every history entry gets an id in history.state, so the shell can tell a new page (an entry
// without one: a link, navigate()) from Back or Forward to one it has seen (scroll.js keeps
// each entry's scroll position under its id). entry.pop is true for Back and Forward.
let seq = 0
const newId = () => `${Date.now().toString(36)}-${(seq++).toString(36)}`

function claim() {
  const id = history.state?.entry
  if (id) return { id, known: true }
  const fresh = newId()
  history.replaceState({ ...(history.state ?? {}), entry: fresh }, '')
  return { id: fresh, known: false }
}

const first = claim()
enter(first.id)
export const route = $state({ ...parse(), entry: { id: first.id, pop: false, initial: true } })

// How a change of page is applied: straight away unless the shell sets a transition
// (App.svelte cross-fades, lib/view-transition.js). Query-only changes are always direct.
let transition = (path, apply) => apply()
/** fn(path, apply) must call apply() exactly once, now or inside its transition. */
export function setRouteTransition(fn) {
  transition = fn
}

function sync() {
  const path = parse().path
  if (path !== route.path) transition(path, apply)
  else apply()
}

// Reads the location when it runs (a transition may call it a frame later, after another
// change), so a late or repeated call is harmless.
function apply() {
  const next = parse()
  const { id, known } = claim()
  route.path = next.path
  route.query = next.query
  if (id !== route.entry.id) {
    enter(id) // scrolls from here on belong to the new entry
    route.entry = { id, pop: known, initial: false }
  }
}

window.addEventListener('hashchange', sync)

function build(path, query) {
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== '' && v !== null && v !== undefined && v !== false) params.set(k, String(v))
  }
  const qs = params.toString()
  return `#${path}${qs ? `?${qs}` : ''}`
}

/** Go to a page (adds a history entry). */
export function navigate(path, query = {}) {
  const hash = build(path, query)
  if (hash === window.location.hash) return
  window.location.hash = hash
}

/** Go to another address in place of this one, so Back doesn't return here (an address that has moved). */
export function redirect(path, query = {}) {
  history.replaceState(history.state, '', build(path, query))
  sync()
}

/**
 * Merge changes into the current page's query. Empty values are removed.
 * replace=true updates the URL without a new history entry (use for typing).
 */
export function setQuery(patch, { replace = false } = {}) {
  const query = { ...route.query, ...patch }
  const hash = build(route.path, query)
  if (hash === window.location.hash) return
  if (replace) {
    history.replaceState(history.state, '', hash) // keeps the entry's id (and its scroll position)
    sync()
  } else {
    window.location.hash = hash
  }
}

export function href(path, query = {}) {
  return build(path, query)
}

/** Read a positive integer from the query, with a default. */
export function intParam(value, fallback) {
  const n = Number.parseInt(value, 10)
  return Number.isFinite(n) && n > 0 ? n : fallback
}
