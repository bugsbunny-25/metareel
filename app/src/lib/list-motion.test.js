import { expect, test } from 'vitest'
import { changes, plays } from './list-motion.svelte.js'

test('counts rows that came and went', () => {
  expect(changes([1, 2, 3], [2, 3, 4])).toBe(2)
  expect(changes([1, 2], [2, 1])).toBe(0)
})

test('plays for a few changes in the same view, never on the first showing, a filter or a big change', () => {
  const was = { ids: [1, 2, 3], view: 'all' }
  expect(plays(null, [1], 'all')).toBe(false)
  expect(plays(was, [1, 3], 'all')).toBe(true)
  expect(plays(was, [1, 3], 'films')).toBe(false)
  expect(plays(was, [1, 2, 3, 4, 5, 6, 7], 'all')).toBe(true)
  expect(plays(was, [1, 2, 3, 4, 5, 6, 7, 8], 'all')).toBe(false)
})
