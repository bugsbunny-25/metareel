import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { toasts, toast, holdToasts, releaseToasts } from './toast.svelte.js'
import { resetUserState } from './user-state.js'

const texts = () => toasts.items.map((t) => t.text)

describe('toasts', () => {
  beforeEach(() => { vi.useFakeTimers(); resetUserState() })
  afterEach(() => { releaseToasts(); resetUserState(); vi.useRealTimers() })

  test('leave after their time: 3.2 s, errors 6 s', () => {
    toast('Saved')
    toast('Failed', 'error')
    vi.advanceTimersByTime(3200)
    expect(texts()).toEqual(['Failed'])
    vi.advanceTimersByTime(2800)
    expect(texts()).toEqual([])
  })

  test('stay while held, then get only the time they had left', () => {
    toast('Saved')
    vi.advanceTimersByTime(3000)
    holdToasts()
    vi.advanceTimersByTime(60_000)
    expect(texts()).toEqual(['Saved'])
    releaseToasts()
    vi.advanceTimersByTime(199)
    expect(texts()).toEqual(['Saved'])
    vi.advanceTimersByTime(1)
    expect(texts()).toEqual([])
  })

  test('one arriving while held waits for the release', () => {
    holdToasts()
    toast('Saved')
    vi.advanceTimersByTime(10_000)
    expect(texts()).toEqual(['Saved'])
    releaseToasts()
    vi.advanceTimersByTime(3200)
    expect(texts()).toEqual([])
  })

  test('a user change clears them and the hold', () => {
    toast('Saved')
    holdToasts()
    resetUserState()
    expect(texts()).toEqual([])
    toast('Next')
    vi.advanceTimersByTime(3200)
    expect(texts()).toEqual([])
  })

  test('pointer and focus holds are tracked separately', () => {
    toast('Saved')
    vi.advanceTimersByTime(2000)
    holdToasts('pointer')
    holdToasts('focus')
    releaseToasts('pointer')
    vi.advanceTimersByTime(10_000)
    expect(texts()).toEqual(['Saved']) // still held by focus
    releaseToasts('focus')
    vi.advanceTimersByTime(1199)
    expect(texts()).toEqual(['Saved'])
    vi.advanceTimersByTime(1)
    expect(texts()).toEqual([])
  })
})
