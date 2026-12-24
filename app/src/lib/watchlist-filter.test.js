import { expect, test } from 'vitest'
import { NO_FILTERS, filterRows, filtersFrom, genresOf, mostLimiting, queryFor, sortRows } from './watchlist-filter.js'

const row = (title, x = {}) => ({ kind: 'movie', title, runtime: 100, genres: [], imdb: 7, added: 1, streaming: false, mine: false, cinema: false, charting: null, left: null, ...x })
const rows = [
  row('Short', { runtime: 80, genres: ['Comedy'], mine: true, streaming: true, added: 3 }),
  row('Mid', { runtime: 119, genres: ['Animation', 'Family'], imdb: 8.2, added: 2 }),
  row('Long', { runtime: 160, genres: ['Drama'], imdb: null, streaming: true, added: 1 }),
  row('Unknown', { runtime: null, genres: ['Comedy'], added: 4, kind: 'tv' }),
]
const f = (x) => ({ ...NO_FILTERS, ...x })
const titles = (x) => filterRows(rows, f(x)).rows.map((t) => t.title)

test('each filter, and genres meaning either', () => {
  expect(titles({ length: '90' })).toEqual(['Short'])
  expect(titles({ length: '120' })).toEqual(['Short', 'Mid'])
  expect(titles({ length: 'long' })).toEqual(['Long'])
  expect(titles({ genres: ['Comedy', 'Animation'] })).toEqual(['Short', 'Mid', 'Unknown'])
  expect(titles({ where: 'mine' })).toEqual(['Short'])
  expect(titles({ where: 'streaming' })).toEqual(['Short', 'Long'])
  expect(titles({ imdb: '8' })).toEqual(['Mid'])
  expect(titles({ kind: 'tv' })).toEqual(['Unknown'])
})
test('an unknown length or rating is left out only by its own filter, and counted', () => {
  expect(titles({ genres: ['Drama'] })).toEqual(['Long'])
  expect(filterRows(rows, f({ length: '120' })).unknown).toEqual({ length: 1 })
  expect(filterRows(rows, f({ imdb: '6', kind: 'movie' })).unknown).toEqual({ imdb: 1 })
  expect(filterRows(rows, f({ length: '120', kind: 'movie' })).unknown).toEqual({})
})
test('nothing left: the filter that hides the most', () => {
  expect(mostLimiting(rows, f({ length: '90', imdb: '8' }))).toEqual({ key: 'length', n: 1 })
  expect(mostLimiting(rows, f({ where: 'cinema', genres: ['Comedy'] }))).toEqual({ key: 'where', n: 2 })
  expect(mostLimiting(rows, f({ where: 'cinema', imdb: '8', kind: 'tv' }))).toBe(null)
})
test('sorts keep unknowns last', () => {
  expect(sortRows(rows, 'short').map((t) => t.title)).toEqual(['Short', 'Mid', 'Long', 'Unknown'])
  expect(sortRows(rows, 'rated').at(-1).title).toBe('Long')
  expect(sortRows(rows, 'added')[0].title).toBe('Long')
})
test('the address goes both ways, and old ones still work', () => {
  const x = f({ kind: 'movie', length: '120', genres: ['Comedy', 'Animation'], where: 'mine', imdb: '7', chart: true })
  expect(filtersFrom(queryFor(x))).toEqual(x)
  expect(filtersFrom({ show: 'charting' }).chart).toBe(true)
  expect(filtersFrom({ show: 'mine' }).where).toBe('mine')
  expect(filtersFrom({ length: 'nonsense' })).toEqual(NO_FILTERS)
})
test('genres, most common first', () => expect(genresOf(rows)[0]).toBe('Comedy'))
