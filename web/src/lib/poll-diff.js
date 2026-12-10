// Detects rows that appeared or changed between polls for the same view/filter
// scope, so polled tables can briefly highlight updated rows without flashing
// on initial load or when the user changes filters or pages.

export const HIGHLIGHT_MS = 1600

/**
 * Pure diff against a previous `key -> fingerprint` Map.
 * When `prev` is null (initial snapshot for a scope), returns an empty changed set.
 */
export function diffRows(prev, items, keyOf, fingerprintOf) {
  const next = new Map()
  const changed = new Set()
  let idx = 0
  for (const item of items ?? []) {
    const key = keyOf(item, idx++)
    const fp = fingerprintOf(item)
    next.set(key, fp)
    if (prev && (!prev.has(key) || prev.get(key) !== fp)) {
      changed.add(key)
    }
  }
  return { next, changed }
}

/**
 * Stateful tracker that remembers the last snapshot per scope and emits a
 * `{ [key]: seq }` map of currently highlighted rows via `onChange`, clearing
 * each row automatically after `holdMs`. Alternating `seq % 2` lets CSS replay
 * the highlight animation if the same row updates on consecutive polls.
 */
export function createPollTracker({ holdMs = HIGHLIGHT_MS, onChange } = {}) {
  let scope = null
  let prev = null
  let seq = 0
  let active = {}
  const timers = new Map()

  function emit() {
    onChange?.({ ...active })
  }

  function clearTimers() {
    for (const t of timers.values()) clearTimeout(t)
    timers.clear()
  }

  return {
    update(scopeKey, items, keyOf, fingerprintOf) {
      if (scope !== scopeKey) {
        scope = scopeKey
        prev = null
        clearTimers()
        if (Object.keys(active).length) {
          active = {}
          emit()
        }
      }
      const { next, changed } = diffRows(prev, items, keyOf, fingerprintOf)
      prev = next
      if (!changed.size) return changed
      seq += 1
      const nextActive = { ...active }
      for (const key of changed) {
        nextActive[key] = seq
        if (timers.has(key)) clearTimeout(timers.get(key))
        const gen = seq
        timers.set(
          key,
          setTimeout(() => {
            timers.delete(key)
            if (active[key] === gen) {
              const copy = { ...active }
              delete copy[key]
              active = copy
              emit()
            }
          }, holdMs)
        )
      }
      active = nextActive
      emit()
      return changed
    },
    reset() {
      scope = null
      prev = null
      clearTimers()
      if (Object.keys(active).length) {
        active = {}
        emit()
      }
    },
    destroy() {
      clearTimers()
      active = {}
    },
  }
}

/** CSS class name for a highlighted row (`'row-changed-a'`, `'row-changed-b'`, or `''`). */
export function changedClass(map, key) {
  const n = map?.[key]
  if (!n) return ''
  return n % 2 === 1 ? 'row-changed-a' : 'row-changed-b'
}
