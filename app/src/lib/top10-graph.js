// Helpers for Top10Graph's interactive point tooltip (mouse, touch and keyboard).

/** Index of the closest x coordinate in `xs` to `px` (-1 when empty). */
export function nearestIndex(xs, px) {
  if (!xs.length) return -1
  let best = 0
  let dist = Math.abs(xs[0] - px)
  for (let i = 1; i < xs.length; i++) {
    const d = Math.abs(xs[i] - px)
    if (d < dist) {
      dist = d
      best = i
    }
  }
  return best
}

/**
 * Next active day index for a keyboard event on the chart.
 * Returns `undefined` when the key isn't handled, `null` to dismiss (Escape),
 * or an index in `[0, length - 1]`.
 */
export function stepIndex(current, length, key) {
  if (!length) return undefined
  if (key === 'Escape') return null
  if (key === 'Home') return 0
  if (key === 'End') return length - 1
  if (key === 'ArrowLeft') return current == null ? length - 1 : Math.max(0, current - 1)
  if (key === 'ArrowRight') return current == null ? 0 : Math.min(length - 1, current + 1)
  return undefined
}

/** Points across all services on a given ISO day, best rank first. */
export function dayPoints(lines, date) {
  const out = []
  for (const l of lines) {
    const pt = l.pts.find((p) => p.date === date)
    if (pt) out.push({ provider: l.provider, color: l.color, rank: pt.rank })
  }
  return out.sort((a, b) => a.rank - b.rank)
}

/** Place the floating tooltip on the roomier side of the vertical guide line. */
export function tooltipSide(x, width) {
  return x > width * 0.55 ? 'left' : 'right'
}
