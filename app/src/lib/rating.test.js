import { describe, expect, test } from 'vitest'
import { valueAt, fillFor, endOf } from './rating.js'

describe('valueAt', () => {
  test('picks the half-star under the pointer', () => {
    expect(valueAt(1, 100)).toBe(1)
    expect(valueAt(10, 100)).toBe(1)
    expect(valueAt(11, 100)).toBe(2)
    expect(valueAt(55, 100)).toBe(6)
    expect(valueAt(100, 100)).toBe(10)
  })
  test('clamps at the edges (padding outside the stars)', () => {
    expect(valueAt(0, 100)).toBe(1)
    expect(valueAt(-4, 100)).toBe(1)
    expect(valueAt(130, 100)).toBe(10)
  })
  test('no width, no value', () => {
    expect(valueAt(10, 0)).toBeNull()
  })
})

describe('fillFor', () => {
  test('full, half or empty stars', () => {
    expect([1, 2, 3, 4, 5].map((i) => fillFor(7, i))).toEqual(['100%', '100%', '100%', '50%', '0%'])
    expect([1, 2, 3, 4, 5].map((i) => fillFor(null, i))).toEqual(['0%', '0%', '0%', '0%', '0%'])
    expect(fillFor(10, 5)).toBe('100%')
  })
})

describe('endOf', () => {
  test('the star and half a rating ends on', () => {
    expect(endOf(1)).toEqual({ star: 1, half: 'left' })
    expect(endOf(2)).toEqual({ star: 1, half: 'right' })
    expect(endOf(7)).toEqual({ star: 4, half: 'left' })
    expect(endOf(null)).toBeNull()
  })
})

