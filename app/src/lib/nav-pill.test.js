import { describe, expect, test } from 'vitest'
import { measurePill, isScrolled } from './nav-pill.js'

describe('measurePill', () => {
  test('returns left and width of the active nav link', () => {
    const nav = {
      querySelector: (sel) => (sel === '[aria-current="page"]' ? { offsetLeft: 84, offsetWidth: 62 } : null),
    }
    expect(measurePill(nav)).toEqual({ left: 84, width: 62, visible: true })
  })

  test('hides when no link is active or nav is absent', () => {
    expect(measurePill(null)).toEqual({ left: 0, width: 0, visible: false })
    expect(measurePill({ querySelector: () => null })).toEqual({ left: 0, width: 0, visible: false })
    expect(measurePill({ querySelector: () => ({ offsetLeft: 10, offsetWidth: 0 }) })).toEqual({ left: 0, width: 0, visible: false })
  })
})

describe('isScrolled', () => {
  test('activates only past the scroll threshold', () => {
    expect(isScrolled(0)).toBe(false)
    expect(isScrolled(4)).toBe(false)
    expect(isScrolled(5)).toBe(true)
    expect(isScrolled(120)).toBe(true)
    expect(isScrolled(undefined)).toBe(false)
  })
})
