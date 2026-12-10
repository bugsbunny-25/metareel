import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { hoverDwell, prefetchOverview, takeOverview, clearPrefetch, DWELL_MS, PREFETCH_TTL, titleKey } from './prefetch.js'
import { resetUserState } from './user-state.js'

describe('hoverDwell', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  test('fires after the pointer rests 150 ms on one link', () => {
    const fire = vi.fn()
    const d = hoverDwell(fire)
    expect(DWELL_MS).toBe(150)
    d.enter('a')
    vi.advanceTimersByTime(149)
    expect(fire).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(fire).toHaveBeenCalledWith('a')
  })

  test('a sweep across a grid fires nothing: each new link restarts the timer', () => {
    const fire = vi.fn()
    const d = hoverDwell(fire)
    for (const k of ['a', 'b', 'c', 'd', 'e']) {
      d.enter(k)
      vi.advanceTimersByTime(100)
    }
    d.leave()
    vi.advanceTimersByTime(1000)
    expect(fire).not.toHaveBeenCalled()
  })

  test('moving within the same link keeps the timer; leaving stops it', () => {
    const fire = vi.fn()
    const d = hoverDwell(fire)
    d.enter('a')
    vi.advanceTimersByTime(100)
    d.enter('a')
    vi.advanceTimersByTime(50)
    expect(fire).toHaveBeenCalledTimes(1)
    d.enter('b')
    vi.advanceTimersByTime(140)
    d.leave()
    vi.advanceTimersByTime(500)
    expect(fire).toHaveBeenCalledTimes(1)
  })
})

describe('prefetchOverview / takeOverview', () => {
  afterEach(() => clearPrefetch())

  test('the page takes the prefetched request once', async () => {
    const load = vi.fn(() => Promise.resolve({ id: 1 }))
    expect(prefetchOverview('movie', 1, load, 0)).toBe(true)
    const p = takeOverview('movie', 1, 10)
    expect(await p).toEqual({ id: 1 })
    expect(takeOverview('movie', 1, 20)).toBeUndefined()
  })

  test('one request per title per minute', () => {
    const load = vi.fn(() => Promise.resolve({}))
    prefetchOverview('movie', 1, load, 0)
    expect(prefetchOverview('movie', 1, load, PREFETCH_TTL - 1)).toBe(false)
    expect(prefetchOverview('movie', 1, load, PREFETCH_TTL)).toBe(true)
    expect(load).toHaveBeenCalledTimes(2)
  })

  test('a stale prefetch is not offered', () => {
    prefetchOverview('tv', 2, () => Promise.resolve({}), 0)
    expect(takeOverview('tv', 2, PREFETCH_TTL)).toBeUndefined()
  })

  test('a failed prefetch is dropped, so the page and the next hover ask again', async () => {
    const load = vi.fn(() => Promise.reject(new Error('down')))
    prefetchOverview('movie', 3, load, 0)
    await Promise.resolve()
    await Promise.resolve()
    expect(takeOverview('movie', 3, 1)).toBeUndefined()
    expect(prefetchOverview('movie', 3, load, 2)).toBe(true)
  })

  test('a 404 prefetch keeps the cooldown without offering the rejected promise', async () => {
    const load = vi.fn(() => Promise.reject(Object.assign(new Error('Not found'), { status: 404 })))
    prefetchOverview('movie', 9, load, 0)
    await Promise.resolve()
    await Promise.resolve()
    expect(takeOverview('movie', 9, 1)).toBeUndefined()
    expect(prefetchOverview('movie', 9, load, 2)).toBe(false)
    expect(prefetchOverview('movie', 9, load, PREFETCH_TTL)).toBe(true)
  })

  test('emptied when the user changes', () => {
    prefetchOverview('movie', 4, () => Promise.resolve({}), 0)
    resetUserState()
    expect(takeOverview('movie', 4, 1)).toBeUndefined()
  })

  test('the title page key', () => {
    expect(titleKey('movie', 603, 'US')).toBe('me:title:movie:603:US')
  })
})
