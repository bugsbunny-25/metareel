import { describe, expect, test, vi } from 'vitest'
import { duration, overlayTransition, modalTransition, drawerTransition, chipTransition, leave, arrive, settle, rollIn, handOffFocus } from './motion.js'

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

  test('rows leave, arrive and settle; with reduced motion they only fade', () => {
    const row = () => ({ tagName: 'LI', parentElement: {}, closest: () => null, contains: () => false })
    vi.stubGlobal('document', { activeElement: null, body: {} })
    expect(leave(row(), { reduced: false }).css(0, 1)).toContain('translateX(28px)')
    expect(leave(row(), { reduced: true }).css(0, 1)).not.toContain('translate')
    expect(arrive(null, { reduced: true }).css(0, 1)).not.toContain('scale')
    expect(rollIn(null, { by: 0, reduced: false }).css(0, 1)).toContain('translateY(0px)')
    for (const t of [leave(row(), { play: false }), arrive(null, { play: false }), settle(row(), {}, { play: false }), settle(row(), {}, { reduced: true })]) expect(t.duration).toBe(0)
    vi.unstubAllGlobals()
  })

  test('focus goes to the same button in the next row, also when the pressed one lost it by being disabled', () => {
    const button = { focus: vi.fn() }
    const next = { querySelector: () => button }
    const body = {}
    const row = { nextElementSibling: next, contains: () => false }
    handOffFocus(row, '', { activeElement: body, body })
    expect(button.focus).not.toHaveBeenCalled()
    handOffFocus(row, 'delete', { activeElement: body, body })
    expect(button.focus).toHaveBeenCalledOnce()
  })
})
