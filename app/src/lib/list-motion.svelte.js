// Whether a list's latest change plays (rows leave, arrive and slide) or just swaps. A change
// plays when it follows an action: at most MAX_CHANGES rows came or went, in the same view of the
// list. Another filter, sort or page has no motion (docs/motion.md, rule 7), and neither has the
// first time it shows.

export const MAX_CHANGES = 4

/** Compare two lists of ids: how many came or went, and whether anything differs at all. */
export function changes(before, after) {
  const a = new Set(before), b = new Set(after)
  let n = 0
  for (const id of a) if (!b.has(id)) n++
  for (const id of b) if (!a.has(id)) n++
  return n
}

/** Whether going from `before` to `after` plays. before: { ids, view } or null. */
export function plays(before, ids, view) {
  if (!before || before.view !== view ) return false
  return changes(before.ids, ids) <= MAX_CHANGES
}

/**
 * ids(): the list's keys now; view(): a string that changes with the filter, sort or page.
 * Read `play` in the list's transitions, and `size` ({ n, play }) in use:easeHeight.
 */
export function listMotion(ids, view = () => '') {
  let last = null
  const play = $derived.by(() => {
    const now = ids()
    const v = view()
    const yes = plays(last, now, v)
    last = { ids: now, view: v }
    return { yes, n: now.length }
  })
  // Read on every change, whether or not a transition asks, so it compares with the list on screen.
  $effect.pre(() => void play)
  return {
    get play() { return { play: play.yes } },
    get size() { return { n: play.n, play: play.yes } },
  }
}
