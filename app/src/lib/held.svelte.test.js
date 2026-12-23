import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Held } from './held.svelte.js'
import { clearCache } from './cache.js'

beforeEach(() => { vi.useFakeTimers(); clearCache() })
afterEach(() => vi.useRealTimers())

const slow = (value, ms) => () => new Promise((r) => setTimeout(() => r(value), ms))

test('the old result stays until the next is in, and dims after 250 ms', async () => {
  const h = new Held()
  let stop = h.load('pub:a', slow('A', 10))
  await vi.advanceTimersByTimeAsync(10)
  expect(h).toMatchObject({ value: 'A', key: 'pub:a', busy: false })
  stop()
  stop = h.load('pub:b', slow('B', 400))
  await vi.advanceTimersByTimeAsync(240)
  expect(h).toMatchObject({ value: 'A', busy: true, dim: false })
  await vi.advanceTimersByTimeAsync(20)
  expect(h).toMatchObject({ value: 'A', key: 'pub:a', dim: true })
  await vi.advanceTimersByTimeAsync(200)
  expect(h).toMatchObject({ value: 'B', key: 'pub:b', busy: false, dim: false })
  stop()
})

test('a filter changed twice shows only the last result, whichever answers first', async () => {
  const h = new Held()
  h.load('pub:a', slow('A', 500))()
  h.load('pub:b', slow('B', 50))
  await vi.advanceTimersByTimeAsync(600)
  expect(h.value).toBe('B')
})

test('a failed filter drops the old result, even when it is tried again', async () => {
  const h = new Held()
  h.load('pub:a', slow('A', 1))
  await vi.advanceTimersByTimeAsync(1)
  const fail = () => Promise.reject(new Error('down'))
  h.load('pub:b', () => new Promise(() => {}))()
  h.load('pub:b', fail, undefined, { explain: (e) => `It is ${e.message}.` })
  await vi.advanceTimersByTimeAsync(1)
  expect(h).toMatchObject({ value: null, key: null, error: 'It is down.', busy: false })
})

test('once: the key on screen is not read again, and an abandoned filter stops being busy', async () => {
  const h = new Held()
  h.load('pub:a', slow('A', 1))
  await vi.advanceTimersByTimeAsync(1)
  h.load('pub:b', slow('B', 500))()
  expect(h.busy).toBe(true)
  const again = vi.fn()
  h.load('pub:a', again, undefined, { once: true })
  expect(again).not.toHaveBeenCalled()
  expect(h).toMatchObject({ value: 'A', busy: false })
})
