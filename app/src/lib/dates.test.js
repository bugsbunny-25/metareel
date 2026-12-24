import { expect, test } from 'vitest'
import { dayLabel, nearDay, nearDayIn } from './dates.js'

const today = '2026-12-22' // a Tuesday
const like = (day, opts) => new Intl.DateTimeFormat(undefined, { ...opts, timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`))

test('the year shows only when it isn’t this one', () => {
  expect(dayLabel('2026-03-05', today)).toBe(like('2026-03-05', { day: 'numeric', month: 'short' }))
  expect(dayLabel('2025-12-31', today)).toBe(like('2025-12-31', { day: 'numeric', month: 'short', year: 'numeric' }))
})
test('the last week reads as days', () => {
  expect(nearDay('2026-12-22', today)).toBe('Today')
  expect(nearDay('2026-12-21', today)).toBe('Yesterday')
  expect(nearDay('2026-12-16', today)).toBe(like('2026-12-16', { weekday: 'long' }))
  expect(nearDay('2026-12-15', today)).toBe(dayLabel('2026-12-15', today))
  expect(nearDay('2026-12-23', today)).toBe(dayLabel('2026-12-23', today))
  expect(nearDayIn('2026-12-21', today)).toBe('yesterday')
})
