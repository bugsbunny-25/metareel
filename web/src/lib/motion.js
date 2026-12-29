// Motion helpers for the admin console. Svelte transitions and animate:flip run
// on the Web Animations API / JS ticks and ignore the CSS prefers-reduced-motion
// rule in app.css, so every duration goes through here.
import { prefersReducedMotion } from 'svelte/motion'
import { flip } from 'svelte/animate'
import { cubicIn, cubicOut, quintOut } from 'svelte/easing'

/** Returns `ms` when motion is allowed, or 0 under prefers-reduced-motion. */
export function duration(ms, reduced = prefersReducedMotion.current) {
  return reduced ? 0 : ms
}

/** Backdrop fade for Modal, Drawer and Glossary (enter and exit). */
export function overlayTransition(node, { reduced = prefersReducedMotion.current } = {}) {
  const d = duration(150, reduced)
  return {
    duration: d,
    easing: cubicOut,
    css: (t) => `opacity: ${t}`,
  }
}

/** Pop + subtle vertical shift for Modal (enter and exit). */
export function modalTransition(node, { reduced = prefersReducedMotion.current } = {}) {
  const d = duration(160, reduced)
  return {
    duration: d,
    easing: cubicOut,
    css: (t, u) => `opacity: ${t}; transform: translateY(${6 * u}px) scale(${0.97 + 0.03 * t})`,
  }
}

/** Slide + fade for right-edge Drawer and Glossary (enter and exit). */
export function drawerTransition(node, { reduced = prefersReducedMotion.current } = {}) {
  const d = duration(180, reduced)
  return {
    duration: d,
    easing: cubicOut,
    css: (t, u) => `opacity: ${t}; transform: translateX(${28 * u}px)`,
  }
}

/** Filter chip enter/exit transition. */
export function chipTransition(node, { reduced = prefersReducedMotion.current } = {}) {
  const d = duration(140, reduced)
  if (!d) return { duration: 0 }
  return {
    duration: d,
    easing: cubicOut,
    css: (t) => `opacity: ${t}; transform: scale(${0.94 + 0.06 * t})`,
  }
}

// Follow-through: what happens after an action (docs/design/app-spec.html), as in the user app.
export const LEAVE = 170
export const CLOSE = 320

const reducedNow = () => prefersReducedMotion.current

/** P3, the new text: rolls in from below (up = 1) or above (-1) by `by` px. Reduced motion: a fade. */
export function rollIn(_, { up = 1, by = 18, reduced = reducedNow() } = {}) {
  return { duration: reduced ? 200 : 320, easing: quintOut, css: (t, u) => `opacity:${t};${reduced ? '' : `transform:translateY(${u * by * up}px)`}` }
}

/** P3, the old text, on its way out over the new one. */
export function rollOut(_, { up = 1, by = 18, reduced = reducedNow() } = {}) {
  return { duration: 200, easing: quintOut, css: (t, u) => `opacity:${t};${reduced ? '' : `transform:translateY(${-u * by * up}px)`}` }
}

// When a row last left each list, so the rows below wait until it has gone.
const leftAt = new WeakMap()

/**
 * P4, the row: slides 28 px and fades. Focus in it moves to the row that takes its place. act: the
 * data-act of the button that removed it, whose focus was lost when it was disabled.
 */
export function leave(node, { play = true, act = '', reduced = reducedNow() } = {}) {
  if (!play) return { duration: 0 }
  for (const list of [node.parentElement, node.closest('table')?.parentElement]) if (list) leftAt.set(list, performance.now())
  for (const row of node.tagName === 'TR' ? [node] : node.rows ?? []) keepCells(row)
  handOffFocus(node, act)
  return { duration: LEAVE, easing: cubicIn, css: (t, u) => `opacity:${t};${reduced ? '' : `transform:translateX(${u * 28}px)`}` }
}

// A leaving table row is taken out of the table, and its cells would shrink to their text: they
// keep the column widths.
function keepCells(row) {
  const table = row.closest('table')
  const like = (table?.tHead?.rows[0] ?? [...(table?.rows ?? [])].find((r) => r !== row))?.cells ?? []
  if (row.cells.length !== like.length) return
  ;[...row.cells].forEach((cell, i) => {
    if (!like[i] || getComputedStyle(cell).display !== 'table-cell') return
    cell.style.boxSizing = 'border-box'
    cell.style.width = cell.style.minWidth = cell.style.maxWidth = `${like[i].getBoundingClientRect().width}px`
  })
}

/** P5, the row: fades in from 0.96 once its neighbours have made room. */
export function arrive(_, { play = true, reduced = reducedNow() } = {}) {
  if (!play) return { duration: 0 }
  if (reduced) return { duration: 240, css: (t) => `opacity:${t}` }
  return { delay: 90, duration: 240, easing: quintOut, css: (t) => `opacity:${t};transform:scale(${0.96 + 0.04 * t})` }
}

/** P4 and P5, the rows around it: slide to their new places (`animate:settle`), after a leaving row has gone. */
export function settle(node, rects, { play = true, reduced = reducedNow() } = {}) {
  if (!play || reduced || !inView(rects.from, rects.to)) return { duration: 0 }
  // Only rows closing the gap wait for it; one that makes room for a new row moves at once.
  const delay = rects.to.top < rects.from.top ? closeDelay(node.parentElement) : 0
  return flip(node, rects, { delay, duration: CLOSE, easing: quintOut })
}

// Rows that start and end off screen just take their places, so a long list moves as cheaply as a short one.
const inView = (...boxes) => boxes.some((b) => b.bottom > 0 && b.top < innerHeight)

/** How long rows wait before closing the gap: LEAVE when one is leaving this list, else 0. */
export const closeDelay = (list) => (performance.now() - (leftAt.get(list) ?? -1e9) < LEAVE ? LEAVE : 0)

const FOCUSABLE = 'a[href]:not([tabindex="-1"]), button:not([disabled]), summary, input, select'

/** Focus inside a row that leaves goes to the same kind of control in the next row, else the one before, else the list's heading. */
export function handOffFocus(node, act = '', doc = document) {
  const at = doc.activeElement
  if (act && at === doc.body) ;
  else if (at && node.contains(at)) act = at.dataset.act
  else return
  const live = (el) => el && !el.inert && el.querySelector?.(FOCUSABLE)
  let to = node.nextElementSibling
  while (to && !live(to)) to = to.nextElementSibling
  if (!to) {
    to = node.previousElementSibling
    while (to && !live(to)) to = to.previousElementSibling
  }
  if (to) {
    const same = act ? to.querySelector(`[data-act="${act}"]:not([disabled])`) : null
    ;(same ?? to.querySelector(FOCUSABLE)).focus({ preventScroll: true })
    return
  }
  const heading = node.closest('section')?.querySelector('h1, h2, h3') ?? doc.querySelector('main h1')
  if (!heading) return
  heading.tabIndex = -1
  heading.focus({ preventScroll: true })
}

/**
 * `{@attach fromAction(easeHeight, () => motion.size)}`: a list whose number of rows changes grows or shrinks to its new height
 * with its rows, so what follows it on the page moves with them. Pass { n, play }.
 */
export function easeHeight(node, params) {
  // While the list is taller than its rows, they stay at the top instead of stretching.
  node.style.alignContent = 'start'
  let last = node.offsetHeight
  let n = params.n
  let running = null
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (!running) last = node.offsetHeight }) : null
  ro?.observe(node)
  return {
    update(next) {
      if (next.n === n) return
      n = next.n
      const from = running ? node.offsetHeight : last
      running?.cancel()
      running = null
      last = node.offsetHeight
      if (!next.play || reducedNow() || from === last) return
      running = node.animate([{ height: `${from}px` }, { height: `${last}px` }], { delay: last < from ? closeDelay(node) : 0, duration: CLOSE, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'backwards' })
      const mine = running
      running.onfinish = () => { if (running === mine) { running = null; last = node.offsetHeight } }
    },
    destroy: () => { ro?.disconnect(); running?.cancel() },
  }
}
