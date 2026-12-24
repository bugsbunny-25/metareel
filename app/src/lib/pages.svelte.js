// Lazily loaded pages: each gets its own chunk, so the first load only fetches the
// shell and Home. A page's chunk is fetched in the background as soon as you point at,
// focus or touch a link to it (prefetchLink), and once signed in the one or two pages
// you're most likely to open next are fetched when the browser is idle (prefetchLikely).
const loaders = {
  title: () => import('../pages/Title.svelte'),
  diary: () => import('../pages/Diary.svelte'),
  watchlist: () => import('../pages/Watchlist.svelte'),
  library: () => import('../pages/Library.svelte'),
  stats: () => import('../pages/Stats.svelte'),
  tv: () => import('../pages/TV.svelte'),
  movies: () => import('../pages/Movies.svelte'),
  you: () => import('../pages/You.svelte'),
  statsDetailed: () => import('../pages/StatsDetailed.svelte'),
  episode: () => import('../pages/Episode.svelte'),
  watch: () => import('../pages/Watch.svelte'),
  settings: () => import('../pages/Settings.svelte'),
  discover: () => import('../pages/Discover.svelte'),
  show: () => import('../pages/Show.svelte'),
  person: () => import('../pages/Person.svelte'),
  import: () => import('../pages/Import.svelte'),
  collection: () => import('../pages/Collection.svelte'),
  disc: () => import('../pages/Disc.svelte'),
  lists: () => import('../pages/Lists.svelte'),
  list: () => import('../pages/List.svelte'),
  year: () => import('../pages/Year.svelte'),
  setup: () => import('../pages/Setup.svelte'),
}

const loaded = $state({})
const failed = $state({})
const pending = new Set()
const background = new Set()

// A background fetch that fails says nothing (opening the page tries again),
// unless the page was opened while it was still running.
function start(name, quiet = false) {
  if (!quiet) background.delete(name)
  if (loaded[name] || pending.has(name)) return
  pending.add(name)
  if (quiet) background.add(name)
  loaders[name]().then(
    (m) => (loaded[name] = m.default),
    (err) => {
      pending.delete(name)
      if (!background.delete(name)) failed[name] = err
    },
  )
}

/** The page's component once its chunk has loaded (starting the load if needed), else undefined. */
export function pageComponent(name) {
  if (!failed[name]) start(name)
  return loaded[name]
}

/** Whether the page can render at once (its code is loaded), e.g. for a cross-fade to it. */
export const pageReady = (name) => name === 'home' || name === 'missing' || !!loaded[name]

/** Why the page's chunk failed to load (e.g. a new version replaced it), if it did. */
export const pageError = (name) => failed[name]

/** Try a failed page again. */
export function retryPage(name) {
  delete failed[name]
  start(name)
}

// Which page a path shows: fixed paths, then the ones with ids. Anything else is 'missing'.
const PATHS = { '/': 'home', '/charts': 'discover', '/discover': 'discover', '/tv': 'tv', '/movies': 'movies', '/watchlist': 'watchlist', '/library': 'library', '/diary': 'diary', '/you': 'you', '/you/stats': 'statsDetailed', '/you/lists': 'lists', '/setup': 'setup', '/stats': 'stats', '/settings': 'settings', '/import': 'import', '/collection': 'collection' }
const PATTERNS = [
  ['title', /^\/title\/(movie|tv)\/(\d+)$/],
  ['show', /^\/show\/(\d+)$/],
  ['person', /^\/person\/(\d+)$/],
  ['episode', /^\/episode\/(\d+)\/(\d+)\/(\d+)$/],
  ['watch', /^\/watch\/(\d+)$/],
  ['list', /^\/list\/(\d+)$/],
  ['year', /^\/year\/(\d{4})$/],
  ['disc', /^\/collection\/(\d+)$/],
]

/** The page name for a route path ("/title/movie/603" → "title"). */
export function pageFor(path) {
  return PATHS[path] ?? PATTERNS.find(([, re]) => re.test(path))?.[0] ?? 'missing'
}

/** Fetch the chunk of the page an in-app link (href="#/…") opens, quietly. */
export function prefetchLink(href) {
  if (!href?.startsWith('#/')) return
  const name = pageFor(href.slice(1).split('?')[0])
  if (loaders[name] && !failed[name]) start(name, true)
}

// From Home, most visits go to a title (the Top 10 and rows are posters) or to Discover.
const LIKELY = ['title', 'discover']

/** When the browser is idle, fetch the pages most likely to be opened next (not on Save-Data). */
export function prefetchLikely() {
  if (navigator.connection?.saveData) return
  const idle = window.requestIdleCallback ?? ((cb) => setTimeout(cb, 1500))
  idle(() => LIKELY.forEach((name) => start(name, true)))
}
