import { describe, expect, test, vi } from 'vitest'
import { PagedList, changes, plays } from './list.svelte.js'

test('counts rows that came and went', () => {
  expect(changes([1, 2, 3], [2, 3, 4])).toBe(2)
  expect(changes([1, 2], [2, 1])).toBe(0)
})

test('plays for a few changes in the same view, never on a first showing, a filter or a big change', () => {
  const was = { ids: [1, 2, 3], view: 'all' }
  expect(plays(null, [1], 'all')).toBe(false)
  expect(plays(was, [1, 3], 'all')).toBe(true)
  expect(plays(was, [1, 3], 'failed')).toBe(false)
  expect(plays(was, [4, 5, 6, 7, 8], 'all')).toBe(false)
})

describe('PagedList', () => {
  const later = () => { const d = {}; d.p = new Promise((ok, no) => Object.assign(d, { ok, no })); return d }
  const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }
  const page = (...ids) => ({ items: ids.map((id) => ({ id })), total: ids.length })

  test('keeps the old rows while another filter loads, and dims them once it is slow', async () => {
    vi.useFakeTimers()
    const l = new PagedList()
    l.load('a', async () => page(1))
    await flush()
    expect([l.key, l.data.total, l.stale]).toEqual(['a', 1, false])
    const next = later()
    l.load('b', () => next.p)
    vi.advanceTimersByTime(249)
    expect([l.data.items[0].id, l.stale]).toEqual([1, false])
    vi.advanceTimersByTime(1)
    expect(l.stale).toBe(true)
    next.ok(page(2))
    await flush()
    expect([l.data.items[0].id, l.key, l.stale, l.loading]).toEqual([2, 'b', false, false])
    vi.useRealTimers()
  })

  test('a slower answer for an earlier filter is ignored', async () => {
    const l = new PagedList()
    const [a, b] = [later(), later()]
    const stop = l.load('a', () => a.p)
    stop()
    l.load('b', () => b.p)
    b.ok(page(2))
    await flush()
    a.ok(page(1))
    await flush()
    expect([l.data.items[0].id, l.key]).toEqual([2, 'b'])
  })

  test('a refresh never dims, and a failed one keeps the rows', async () => {
    vi.useFakeTimers()
    const l = new PagedList()
    l.load('a', async () => page(1))
    await flush()
    const again = later()
    l.load('a', () => again.p)
    vi.advanceTimersByTime(1000)
    expect(l.stale).toBe(false)
    again.no(new Error('offline'))
    await flush()
    expect([l.data.total, l.error, l.loading]).toEqual([1, 'offline', false])
    vi.useRealTimers()
  })
})
