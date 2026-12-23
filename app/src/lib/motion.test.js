import { afterEach, describe, expect, test, vi } from 'vitest'
import { duration, after, toMs, rollIn, rollOut, leave, arrive, settle, drawn, closeDelay, handOffFocus, LEAVE, SKELETON_DELAY } from './motion.js'

// The browser's setting, as Svelte reports it: here, reduce.
const media = vi.hoisted(() => ({ current: true }))
vi.mock('svelte/animate', () => ({ flip: (_node, _rects, options) => options }))
vi.mock('svelte/motion', () => ({ prefersReducedMotion: media }))

describe('duration', () => {
  test('token durations when motion is allowed', () => {
    expect(duration('fast', false)).toBe(120)
    expect(duration('base', false)).toBe(200)
    expect(duration('slow', false)).toBe(320)
  })
  test('follows the browser setting by default', () => {
    media.current = true
    expect(duration('base')).toBe(0)
    media.current = false
    expect(duration('base')).toBe(200)
  })
  test('0 under reduced motion, whatever the token', () => {
    for (const name of ['fast', 'base', 'slow']) expect(duration(name, true)).toBe(0)
  })
})

describe('toMs', () => {
  test('reads the minified form of a token as well as the source', () => {
    expect(toMs('200ms')).toBe(200)
    expect(toMs(' .2s')).toBe(200)
    expect(toMs('0.12s')).toBe(120)
    expect(toMs('')).toBeNull()
    expect(toMs('fast')).toBeNull()
  })
})

describe('delayed placeholders', () => {
  afterEach(() => vi.useRealTimers())

  test('a read under the threshold shows nothing extra', () => {
    vi.useFakeTimers()
    const shown = vi.fn()
    const cancel = after(SKELETON_DELAY, shown)
    vi.advanceTimersByTime(SKELETON_DELAY - 1)
    cancel() // the page arrived
    vi.advanceTimersByTime(1000)
    expect(shown).not.toHaveBeenCalled()
  })

  test('a slower read shows the placeholder at the threshold, not before', () => {
    vi.useFakeTimers()
    const shown = vi.fn()
    after(SKELETON_DELAY, shown)
    vi.advanceTimersByTime(SKELETON_DELAY - 1)
    expect(shown).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(shown).toHaveBeenCalledOnce()
    expect(SKELETON_DELAY).toBe(250)
  })
})

describe('follow-through', () => {
  // As much of an element as these need.
  const el = (over = {}) => ({ tagName: 'LI', parentElement: {}, closest: () => null, contains: () => false, ...over })
  const doc = { activeElement: null }

  test('reduced motion fades and never moves', () => {
    vi.stubGlobal('document', doc)
    for (const t of [rollIn(null, { reduced: true }), rollOut(null, { reduced: true }), leave(el(), { reduced: true }), arrive(null, { reduced: true }), drawn(null, { reduced: true })]) {
      expect(t.duration).toBeGreaterThan(0)
      expect(t.css(0.5, 0.5)).toMatch(/^opacity:0\.5;?$/)
    }
    expect(settle(el(), {}, { reduced: true }).duration).toBe(0)
    vi.unstubAllGlobals()
  })

  test('a smaller number rolls the other way', () => {
    expect(rollIn(null, { up: 1, by: 9, reduced: false }).css(0, 1)).toContain('translateY(9px)')
    expect(rollIn(null, { up: -1, by: 9, reduced: false }).css(0, 1)).toContain('translateY(-9px)')
    expect(rollOut(null, { up: 1, by: 9, reduced: false }).css(0, 1)).toContain('translateY(-9px)')
  })

  test('nothing plays when a list just swaps', () => {
    for (const t of [leave(el(), { play: false }), arrive(null, { play: false }), settle(el(), {}, { play: false }), drawn(null, { play: false })]) expect(t.duration).toBe(0)
  })

  test('the rows below wait for the leaving one to go', () => {
    vi.stubGlobal('document', doc)
    const list = {}
    expect(closeDelay(list)).toBe(0)
    leave(el({ parentElement: list }), { reduced: false })
    expect(closeDelay(list)).toBe(LEAVE)
    // A row that makes room for a new one doesn't wait, or the new one would lie on top of it.
    vi.stubGlobal('innerHeight', 900)
    const row = el({ parentElement: list, clientWidth: 100, clientHeight: 40 })
    const at = (top) => ({ left: 0, top, bottom: top + 40, width: 100, height: 40 })
    expect(settle(row, { from: at(80), to: at(40) }, { reduced: false }).delay).toBe(LEAVE)
    expect(settle(row, { from: at(40), to: at(80) }, { reduced: false }).delay).toBe(0)
    vi.unstubAllGlobals()
  })

  test('focus in a leaving row goes to the same control in the next one', () => {
    const at = { dataset: { act: 'log' } }
    const same = { focus: vi.fn() }, first = { focus: vi.fn() }
    const next = { querySelector: (q) => (q.startsWith('[data-act="log"]') ? same : first) }
    handOffFocus({ contains: (n) => n === at, nextElementSibling: next }, { activeElement: at })
    expect(same.focus).toHaveBeenCalled()
    expect(first.focus).not.toHaveBeenCalled()
  })
})
