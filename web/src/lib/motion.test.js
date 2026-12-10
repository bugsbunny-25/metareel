import { describe, expect, test, vi } from 'vitest'
import {
  duration,
  flipOpts,
  FLIP_LIMIT,
  pageDirection,
  overlayTransition,
  modalTransition,
  drawerTransition,
  rowEnter,
  chipTransition,
} from './motion.js'

const media = vi.hoisted(() => ({ current: false }))
vi.mock('svelte/motion', () => ({ prefersReducedMotion: media }))

describe('admin motion helpers', () => {
  test('duration follows reduced-motion preference', () => {
    media.current = false
    expect(duration(180)).toBe(180)
    media.current = true
    expect(duration(180)).toBe(0)
    expect(duration(180, false)).toBe(180)
    expect(duration(180, true)).toBe(0)
  })

  test('flipOpts respects row limit and reduced motion', () => {
    expect(flipOpts(50, FLIP_LIMIT, false).duration).toBe(220)
    expect(flipOpts(FLIP_LIMIT, FLIP_LIMIT, false).duration).toBe(220)
    expect(flipOpts(FLIP_LIMIT + 1, FLIP_LIMIT, false).duration).toBe(0)
    expect(flipOpts(10, FLIP_LIMIT, true).duration).toBe(0)
  })

  test('pageDirection detects forward, backward, and unchanged pages', () => {
    expect(pageDirection(1, 2)).toBe(1)
    expect(pageDirection(3, 1)).toBe(-1)
    expect(pageDirection(2, 2)).toBe(0)
    expect(pageDirection(undefined, 1)).toBe(0)
  })

  test('modal, drawer, overlay, and chip transitions return 0 under reduced motion', () => {
    expect(overlayTransition(null, { reduced: false }).duration).toBe(150)
    expect(overlayTransition(null, { reduced: true }).duration).toBe(0)
    expect(modalTransition(null, { reduced: false }).duration).toBe(160)
    expect(modalTransition(null, { reduced: true }).duration).toBe(0)
    expect(drawerTransition(null, { reduced: false }).duration).toBe(180)
    expect(drawerTransition(null, { reduced: true }).duration).toBe(0)
    expect(chipTransition(null, { reduced: false }).duration).toBe(140)
    expect(chipTransition(null, { reduced: true }).duration).toBe(0)
  })

  test('rowEnter animates directionally on page change and skips large or initial lists', () => {
    const fwd = rowEnter(null, { count: 25, dir: 1, animate: true, reduced: false })
    expect(fwd.duration).toBe(160)
    expect(fwd.css(0, 1)).toContain('translateX(10px)')

    const back = rowEnter(null, { count: 25, dir: -1, animate: true, reduced: false })
    expect(back.css(0, 1)).toContain('translateX(-10px)')

    const filtered = rowEnter(null, { count: 25, dir: 0, animate: true, reduced: false })
    expect(filtered.css(0, 1)).toContain('translateY(4px)')

    expect(rowEnter(null, { count: 25, dir: 1, animate: false, reduced: false }).duration).toBe(0)
    expect(rowEnter(null, { count: FLIP_LIMIT + 1, dir: 1, animate: true, reduced: false }).duration).toBe(0)
    expect(rowEnter(null, { count: 10, dir: 1, animate: true, reduced: true }).duration).toBe(0)
  })
})
