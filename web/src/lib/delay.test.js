import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { after, SKELETON_DELAY } from './delay.js'

describe('after (the skeleton delay)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  test('a placeholder shows only once the read has taken 250 ms', () => {
    const show = vi.fn()
    after(SKELETON_DELAY, show)
    vi.advanceTimersByTime(249)
    expect(show).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(show).toHaveBeenCalledOnce()
  })

  test('a read that finishes first (the placeholder unmounts) never shows it', () => {
    const show = vi.fn()
    const cancel = after(SKELETON_DELAY, show)
    vi.advanceTimersByTime(100)
    cancel()
    vi.advanceTimersByTime(1000)
    expect(show).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  test('0 shows at once', () => {
    const show = vi.fn()
    after(0, show)
    expect(show).toHaveBeenCalledOnce()
  })
})
