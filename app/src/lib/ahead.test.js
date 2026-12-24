import { expect, test, vi } from 'vitest'
import { gapBefore, gapText, offersGap, passedGap } from './ahead.js'

const ep = (season_number, episode_number, watch_count = 0, air_date = '2026-01-01') => ({ season_number, episode_number, watch_count, air_date })
const seasons = [
  { season_number: 0, episodes: [ep(0, 1)] },
  { season_number: 1, episodes: [ep(1, 1, 1), ep(1, 2)] },
  { season_number: 2, episodes: [ep(2, 1, 1), ep(2, 2), ep(2, 3, 0, null), ep(2, 4), ep(2, 5)] },
]
const today = '2026-06-01'

test('earlier seasons count; specials, watched and unaired ones don’t', () => {
  const gap = gapBefore(seasons, 2, 4, today)
  expect(gap.map((e) => [e.season_number, e.episode_number])).toEqual([[1, 2], [2, 2]])
  expect(gapText(gap, 2)).toBe('S1 E2 and E2 aren’t ticked')
})
test('ticking a special offers nothing', () => expect(gapBefore(seasons, 0, 2, today)).toEqual([]))
test('short gaps are named, long ones counted', () => {
  expect(gapText([ep(1, 4)], 1)).toBe('E4 isn’t ticked')
  expect(gapText([ep(1, 3), ep(1, 4), ep(1, 5)], 1)).toBe('E3, E4 and E5 aren’t ticked')
  expect(gapText(Array.from({ length: 11 }, (_, i) => ep(1, i + 1)), 1)).toBe('11 earlier episodes aren’t ticked')
})
test('let it pass twice and it stops for that show', () => {
  const box = new Map()
  vi.stubGlobal('localStorage', { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) })
  passedGap('demo', '1')
  expect(offersGap('demo', '1')).toBe(true)
  passedGap('demo', '1')
  expect(offersGap('demo', '1')).toBe(false)
  expect(offersGap('demo', '2')).toBe(true)
  vi.unstubAllGlobals()
})
