import { describe, expect, test } from 'vitest'
import { dayPoints, nearestIndex, stepIndex, tooltipSide } from './top10-graph.js'

describe('nearestIndex', () => {
  test('picks the closest x coordinate', () => {
    const xs = [26, 100, 200, 310]
    expect(nearestIndex(xs, 0)).toBe(0)
    expect(nearestIndex(xs, 60)).toBe(0)
    expect(nearestIndex(xs, 64)).toBe(1)
    expect(nearestIndex(xs, 190)).toBe(2)
    expect(nearestIndex(xs, 500)).toBe(3)
    expect(nearestIndex([], 50)).toBe(-1)
  })
})

describe('stepIndex', () => {
  test('moves across days with arrows, Home, End and clears on Escape', () => {
    expect(stepIndex(null, 5, 'ArrowLeft')).toBe(4)
    expect(stepIndex(null, 5, 'ArrowRight')).toBe(0)
    expect(stepIndex(2, 5, 'ArrowLeft')).toBe(1)
    expect(stepIndex(0, 5, 'ArrowLeft')).toBe(0)
    expect(stepIndex(2, 5, 'ArrowRight')).toBe(3)
    expect(stepIndex(4, 5, 'ArrowRight')).toBe(4)
    expect(stepIndex(2, 5, 'Home')).toBe(0)
    expect(stepIndex(2, 5, 'End')).toBe(4)
    expect(stepIndex(2, 5, 'Escape')).toBeNull()
    expect(stepIndex(2, 5, 'Enter')).toBeUndefined()
    expect(stepIndex(null, 0, 'ArrowRight')).toBeUndefined()
  })
})

describe('dayPoints', () => {
  test('collects points on a date sorted by rank', () => {
    const lines = [
      { provider: 'netflix', color: '#f00', pts: [{ date: '2026-12-01', rank: 4 }, { date: '2026-12-02', rank: 2 }] },
      { provider: 'prime', color: '#00f', pts: [{ date: '2026-12-01', rank: 1 }] },
    ]
    expect(dayPoints(lines, '2026-12-01')).toEqual([
      { provider: 'prime', color: '#00f', rank: 1 },
      { provider: 'netflix', color: '#f00', rank: 4 },
    ])
    expect(dayPoints(lines, '2026-12-02')).toEqual([
      { provider: 'netflix', color: '#f00', rank: 2 },
    ])
    expect(dayPoints(lines, '2026-12-03')).toEqual([])
  })
})

describe('tooltipSide', () => {
  test('places tooltip on the roomier side of the guide', () => {
    expect(tooltipSide(60, 400)).toBe('right')
    expect(tooltipSide(220, 400)).toBe('right')
    expect(tooltipSide(221, 400)).toBe('left')
    expect(tooltipSide(380, 400)).toBe('left')
  })
})
