import { expect, test } from 'vitest'
import { loadedPosters } from './loaded-posters.js'

const chart = { charts: { movies: [{ poster_path: '/a.jpg', item: { kind: 'movie', name: 'A' } }, { poster_path: null, item: { kind: 'movie' } }], tv: [{ poster_url: 'https://x/b.jpg', kind: 'tv_show', name: 'B' }] } }
const mine = [{ tmdb_kind: 'movie', poster_path: '/a.jpg', title: 'A' }, { tmdb_kind: 'movie', poster_path: '/c.jpg', title: 'C' }]

test('takes different posters from what is loaded, charts first', () => {
  expect(loadedPosters('', 3, [[chart], [mine]]).map((p) => p.path)).toEqual(['/a.jpg', 'https://x/b.jpg', '/c.jpg'])
})
test('keeps to one kind and to the count', () => {
  expect(loadedPosters('movie', 3, [[chart], [mine]]).map((p) => p.title)).toEqual(['A', 'C'])
  expect(loadedPosters('', 1, [[chart], [mine]])).toHaveLength(1)
})
test('has none when nothing is loaded', () => expect(loadedPosters('tv', 3, [[], []])).toEqual([]))
