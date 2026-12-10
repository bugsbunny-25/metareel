import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { diffRows, createPollTracker, changedClass, HIGHLIGHT_MS } from './poll-diff.js'

describe('diffRows', () => {
  const keyOf = (r) => r.id
  const fpOf = (r) => `${r.status}|${r.count}`

  test('does not flag anything on the initial snapshot', () => {
    const { next, changed } = diffRows(null, [{ id: 1, status: 'started', count: 0 }], keyOf, fpOf)
    expect(changed.size).toBe(0)
    expect(next.get(1)).toBe('started|0')
  })

  test('flags new rows and rows whose fingerprint changed', () => {
    const first = diffRows(null, [
      { id: 1, status: 'started', count: 1 },
      { id: 2, status: 'succeeded', count: 5 },
    ], keyOf, fpOf)

    const second = diffRows(first.next, [
      { id: 3, status: 'started', count: 0 },
      { id: 1, status: 'succeeded', count: 3 },
      { id: 2, status: 'succeeded', count: 5 },
    ], keyOf, fpOf)

    expect([...second.changed]).toEqual([3, 1])
  })
})

describe('createPollTracker', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  test('highlights changed rows, alternates class on consecutive updates, and expires cleanly', () => {
    let latest = {}
    const tracker = createPollTracker({ holdMs: HIGHLIGHT_MS, onChange: (m) => (latest = m) })
    const keyOf = (r) => r.id
    const fpOf = (r) => r.status

    // Initial load: no highlights.
    tracker.update('page:1', [{ id: 1, status: 'started' }], keyOf, fpOf)
    expect(latest).toEqual({})

    // First poll change: highlighted with -a.
    tracker.update('page:1', [{ id: 1, status: 'succeeded' }], keyOf, fpOf)
    expect(changedClass(latest, 1)).toBe('row-changed-a')

    // Second consecutive poll change before expiry: alternates to -b and resets timer.
    vi.advanceTimersByTime(HIGHLIGHT_MS - 100)
    tracker.update('page:1', [{ id: 1, status: 'partial' }], keyOf, fpOf)
    expect(changedClass(latest, 1)).toBe('row-changed-b')

    // Original timer would have fired, but new timer keeps it active.
    vi.advanceTimersByTime(200)
    expect(changedClass(latest, 1)).toBe('row-changed-b')

    // After full holdMs, highlight clears.
    vi.advanceTimersByTime(HIGHLIGHT_MS)
    expect(latest).toEqual({})
    expect(changedClass(latest, 1)).toBe('')
  })

  test('resets baseline without flashing when scope (filters/page) changes', () => {
    let latest = {}
    const tracker = createPollTracker({ holdMs: HIGHLIGHT_MS, onChange: (m) => (latest = m) })
    const keyOf = (r) => r.id
    const fpOf = (r) => r.status

    tracker.update('page:1', [{ id: 1, status: 'started' }], keyOf, fpOf)
    tracker.update('page:1', [{ id: 1, status: 'succeeded' }], keyOf, fpOf)
    expect(changedClass(latest, 1)).toBe('row-changed-a')

    // Switching to page 2 clears prior highlights and treats page 2 as a fresh baseline.
    tracker.update('page:2', [{ id: 9, status: 'failed' }], keyOf, fpOf)
    expect(latest).toEqual({})
    tracker.destroy()
  })
})
