import { expect, it } from 'vitest'
import { GROUPS, groupOf, pageOf, tabKey } from './discover-pages.js'

it('keeps every address from before the groups', () => {
  const pages = GROUPS.flatMap((g) => g.pages.map(([id]) => id))
  expect(pages.sort()).toEqual(['calendar', 'elsewhere', 'gems', 'leaderboard', 'netflix', 'new', 'patterns', 'people', 'services', 'top10', 'trends'])
  for (const p of pages) expect(pageOf(p)).toBe(p)
  expect(pageOf(undefined)).toBe('top10')
  expect(pageOf('gone')).toBe('top10')
})

it('knows the group of a page', () => {
  expect(groupOf('gems').id).toBe('watch')
  expect(groupOf('netflix').id).toBe('charts')
  expect(groupOf('services').id).toBe('insights')
})

it('moves between tabs with the keyboard, around the ends', () => {
  expect(tabKey('ArrowRight', 3, 4)).toBe(0)
  expect(tabKey('ArrowLeft', 0, 4)).toBe(3)
  expect(tabKey('Home', 2, 4)).toBe(0)
  expect(tabKey('End', 0, 4)).toBe(3)
  expect(tabKey('Enter', 0, 4)).toBeNull()
})
