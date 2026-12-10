import { afterEach, describe, expect, test, vi } from 'vitest'
import { duration, after, toMs, flipOpts, FLIP_LIMIT, SKELETON_DELAY } from './motion.js'

// The browser's setting, as Svelte reports it: here, reduce.
const media = vi.hoisted(() => ({ current: true }))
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

describe('flipOpts', () => {
  test('uses slow duration up to the item limit when motion is allowed', () => {
    expect(flipOpts(10, FLIP_LIMIT, false).duration).toBe(320)
    expect(flipOpts(FLIP_LIMIT, FLIP_LIMIT, false).duration).toBe(320)
    expect(typeof flipOpts(10, FLIP_LIMIT, false).easing).toBe('function')
  })

  test('disables FLIP on large lists and under reduced motion', () => {
    expect(flipOpts(FLIP_LIMIT + 1, FLIP_LIMIT, false).duration).toBe(0)
    expect(flipOpts(5, FLIP_LIMIT, true).duration).toBe(0)
  })
})
