import { expect, test } from 'vitest'
import { moved, sortTitles } from './list-order.js'

test('a title moves and the rest keep their order', () => {
  expect(moved(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd'])
  expect(moved(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c'])
  expect(moved(['a', 'b'], 1, 2)).toEqual(['a', 'b'])
})
test('unknown dates, lengths and ratings go last', () => {
  const t = [{ title: 'B' }, { title: 'A', release_date: '2020-01-01', runtime: 90, imdb_rating: 7 }]
  for (const by of ['release', 'short', 'rated']) expect(sortTitles(t, by)[0].title).toBe('A')
})
