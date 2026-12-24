// The watchlist's filters (docs/design/app-spec.html, Watchlist filters). The rules are the same on
// the phone, whose copy is mobile/src/data/watchlist-filter.ts: change both together.
//
// rows: { kind, title, runtime, genres, imdb, release, added, streaming, mine, cinema, charting, left }

export const LENGTHS = [['', 'Any length'], ['90', 'Under 90 min'], ['120', 'Under 2 h'], ['long', 'Over 2 h']]
export const PLACES = [['', 'Anywhere'], ['mine', 'On my services'], ['streaming', 'On any service'], ['cinema', 'In cinemas']]
export const IMDB = [['', 'Any rating'], ['6', 'IMDb 6+'], ['7', 'IMDb 7+'], ['8', 'IMDb 8+']]
export const NO_FILTERS = { kind: '', length: '', genres: [], where: '', imdb: '', chart: false, left: false }

const has = (table, v) => (table.some(([id]) => id === v) ? v : '')

/** The filters an address asks for. show= is what addresses used before there was more than one. */
export function filtersFrom(q) {
  return {
    kind: q.kind === 'movie' || q.kind === 'tv' ? q.kind : '',
    length: has(LENGTHS, q.length),
    genres: q.genre ? q.genre.split(',').filter(Boolean) : [],
    where: has(PLACES, q.where) || (q.show === 'mine' || q.show === 'streaming' ? q.show : ''),
    imdb: has(IMDB, q.imdb),
    chart: q.chart === '1' || q.show === 'charting',
    left: q.left === '1' || q.show === 'left',
  }
}

/** The address for some filters. */
export const queryFor = (f) => ({ kind: f.kind, length: f.length, genre: f.genres.join(','), where: f.where, imdb: f.imdb, chart: f.chart ? '1' : '', left: f.left ? '1' : '', show: '' })

// Each filter on its own: does a row pass, and is it out only because we don't know?
const TESTS = {
  kind: (t, f) => !f.kind || t.kind === f.kind,
  length: (t, f) => !f.length || (!!t.runtime && (f.length === 'long' ? t.runtime > 120 : t.runtime < Number(f.length))),
  genres: (t, f) => !f.genres.length || f.genres.some((g) => t.genres?.includes(g)),
  where: (t, f) => !f.where || (f.where === 'mine' ? t.mine : f.where === 'cinema' ? t.cinema : t.streaming),
  imdb: (t, f) => !f.imdb || (t.imdb ?? 0) >= Number(f.imdb),
  chart: (t, f) => !f.chart || !!t.charting,
  left: (t, f) => !f.left || (!!t.left && !t.streaming),
}
const UNKNOWN = { length: (t) => !t.runtime, imdb: (t) => t.imdb == null }
const KEYS = Object.keys(TESTS)

export const isOn = (f, k) => (k === 'genres' ? f.genres.length > 0 : !!f[k])
export const activeKeys = (f) => KEYS.filter((k) => isOn(f, k))
export const without = (f, k) => ({ ...f, [k]: NO_FILTERS[k] })
const passes = (t, f, keys = KEYS) => keys.every((k) => TESTS[k](t, f))

/** The rows that pass, and how many are missing only because their length or rating isn't known. */
export function filterRows(rows, f) {
  const unknown = {}
  for (const k of ['length', 'imdb']) {
    if (!isOn(f, k)) continue
    const others = KEYS.filter((x) => x !== k)
    const n = rows.filter((t) => UNKNOWN[k](t) && passes(t, f, others)).length
    if (n) unknown[k] = n
  }
  return { rows: rows.filter((t) => passes(t, f)), unknown }
}

/** With nothing left: the filter to drop first, the one that hides the most, or null. */
export function mostLimiting(rows, f) {
  let best = null
  for (const k of activeKeys(f)) {
    const n = rows.filter((t) => passes(t, without(f, k))).length
    if (n && (!best || n > best.n)) best = { key: k, n }
  }
  return best
}

export const SORTS = [['added', 'Order added'], ['short', 'Shortest'], ['rated', 'Best rated'], ['release', 'Newest'], ['title', 'Title'], ['chart', 'Highest on a chart']]
const last = Number.MAX_SAFE_INTEGER
const BY = {
  added: (a, b) => a.added - b.added,
  short: (a, b) => (a.runtime || last) - (b.runtime || last),
  rated: (a, b) => (b.imdb ?? -1) - (a.imdb ?? -1),
  release: (a, b) => (b.release ?? '').localeCompare(a.release ?? ''),
  title: (a, b) => (a.title ?? '').localeCompare(b.title ?? ''),
  chart: (a, b) => (a.charting?.best_rank ?? last) - (b.charting?.best_rank ?? last),
}
export const sortRows = (rows, sort) => [...rows].sort((a, b) => (BY[sort] ?? BY.added)(a, b) || a.added - b.added)

/** The genres on these rows, most common first. */
export function genresOf(rows) {
  const n = new Map()
  for (const t of rows) for (const g of t.genres ?? []) n.set(g, (n.get(g) ?? 0) + 1)
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([g]) => g)
}

/** What a filter says on its button or chip. */
export function filterLabel(f, k) {
  if (k === 'kind') return f.kind === 'movie' ? 'Films' : 'Shows'
  if (k === 'length') return LENGTHS.find(([v]) => v === f.length)[1]
  if (k === 'genres') return f.genres.length > 2 ? `${f.genres.length} genres` : f.genres.join(', ')
  if (k === 'where') return PLACES.find(([v]) => v === f.where)[1]
  if (k === 'imdb') return IMDB.find(([v]) => v === f.imdb)[1]
  return k === 'chart' ? 'On a chart' : 'Left a service'
}
