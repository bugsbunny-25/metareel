// Motion for code that animates from JavaScript (Svelte transitions, timers). CSS uses the
// tokens directly and is turned off by the reduced-motion rule in app.css; Svelte's
// transitions run on the Web Animations API, which that rule doesn't reach, so they take
// their durations from here.
import { prefersReducedMotion } from 'svelte/motion'
import { flip } from 'svelte/animate'
import { cubicIn, cubicOut, quintOut } from 'svelte/easing'

// Mirrors --dur-* in tokens.css, read from there when a document is available.
const FALLBACK = { fast: 120, base: 200, slow: 320 }

/** A token duration in ms (`fast`, `base`, `slow`), or 0 when the user asks for reduced motion. */
export function duration(name, reduced = prefersReducedMotion.current) {
  if (reduced) return 0
  if (typeof document !== 'undefined') {
    const v = toMs(getComputedStyle(document.documentElement).getPropertyValue(`--dur-${name}`))
    if (v !== null) return v
  }
  return FALLBACK[name]
}

/** A CSS time in ms: the build minifies `200ms` to `.2s`, so both units come back. */
export function toMs(css) {
  const m = /^\s*(\d*\.?\d+)(ms|s)\s*$/.exec(css ?? '')
  if (!m) return null
  return m[2] === 's' ? Math.round(Number(m[1]) * 1000) : Number(m[1])
}

/** How long a read may take before its loading placeholder appears: quicker reads show nothing extra. */
export const SKELETON_DELAY = 250

/** Calls `fn` once `ms` have passed; the returned function cancels it (an $effect's teardown). */
export function after(ms, fn) {
  const t = setTimeout(fn, ms)
  return () => clearTimeout(t)
}

// Follow-through: what happens after an action (docs/design/app-spec.html). Times in ms.
export const DRAW = 260
export const LEAVE = 170
export const CLOSE = 320
/** A drawn tick stays this long, so a fast reply doesn't cut it off. */
export const TICK_HOLD = 280
/** A logged film stays this long, to read the stars. */
export const LOG_HOLD = 700
/** "All caught up" stays this long before the show leaves. */
export const DONE_HOLD = 650

const reducedNow = () => prefersReducedMotion.current
export const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/** P3, the new text: rolls in from below (up = 1) or above (-1) by `by` px. Reduced motion: a fade. */
export function rollIn(_, { up = 1, by = 18, play = true, reduced = reducedNow() } = {}) {
  if (!play) return { duration: 0 }
  return { duration: reduced ? 200 : 320, easing: quintOut, css: (t, u) => `opacity:${t};${reduced ? '' : `transform:translateY(${u * by * up}px)`}` }
}

/** P3, the old text, on its way out over the new one. */
export function rollOut(_, { up = 1, by = 18, play = true, reduced = reducedNow() } = {}) {
  if (!play) return { duration: 0 }
  return { duration: 200, easing: quintOut, css: (t, u) => `opacity:${t};${reduced ? '' : `transform:translateY(${-u * by * up}px)`}` }
}

/** P1: a path with pathLength 1 draws from its start; a filled one fills as it is drawn. */
export function drawn(_, { play = true, reduced = reducedNow() } = {}) {
  if (!play) return { duration: 0 }
  if (reduced) return { duration: 200, css: (t) => `opacity:${t}` }
  return { duration: DRAW, easing: quintOut, css: (t, u) => `stroke-dasharray:1;stroke-dashoffset:${u};fill-opacity:${t};transform-origin:center;transform:scale(${0.9 + 0.1 * t})` }
}

// When a row last left each list, so the rows below wait until it has gone.
const leftAt = new WeakMap()

/** P4, the row: slides 28 px and fades. Focus in it moves to the row that takes its place. */
export function leave(node, { play = true, reduced = reducedNow() } = {}) {
  if (!play) return { duration: 0 }
  for (const list of [node.parentElement, node.closest('table')?.parentElement]) if (list) leftAt.set(list, performance.now())
  if (node.tagName === 'TR') keepCells(node)
  handOffFocus(node)
  return { duration: LEAVE, easing: cubicIn, css: (t, u) => `opacity:${t};${reduced ? '' : `transform:translateX(${u * 28}px)`}` }
}

// A leaving table row is taken out of the table, and its cells would shrink to their text: they
// keep the column widths. (On a phone these tables lay out as blocks, which need nothing.)
function keepCells(row) {
  const like = row.closest('table')?.tHead?.rows[0]?.cells ?? []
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

/**
 * P4 for a whole block in the page's flow (a section whose last row went): it fades, then its
 * height closes, taking the page's gap with it (the parent must be a flex column).
 */
export function fold(node, { play = true, reduced = reducedNow() } = {}) {
  if (!play) return { duration: 0 }
  handOffFocus(node)
  if (reduced) return { duration: LEAVE, css: (t) => `opacity:${t}` }
  const size = boxOf(node)
  const all = LEAVE + CLOSE
  return {
    duration: all,
    css: (_t, u) => `opacity:${1 - cubicIn(Math.min(1, (u * all) / LEAVE))};${size(1 - quintOut(Math.max(0, u * all - LEAVE) / CLOSE))}`,
  }
}

/** P5 for a whole block: its space opens, then it fades in. */
export function unfold(node, { play = true, reduced = reducedNow() } = {}) {
  if (!play) return { duration: 0 }
  if (reduced) return { duration: 240, css: (t) => `opacity:${t}` }
  const size = boxOf(node)
  return {
    duration: 330,
    css: (t) => `opacity:${quintOut(Math.max(0, t * 330 - 90) / 240)};${size(quintOut(Math.min(1, (t * 330) / CLOSE)))}`,
  }
}

// The CSS that gives a block k (0 to 1) of the space it takes: its height, padding, margins and
// the gap its parent puts after it.
function boxOf(node) {
  const css = getComputedStyle(node)
  const px = (v) => Number.parseFloat(v) || 0
  const h = node.offsetHeight
  const gap = px(getComputedStyle(node.parentElement).rowGap)
  const [mt, mb, pt, pb] = [css.marginTop, css.marginBottom, css.paddingTop, css.paddingBottom].map(px)
  return (k) => `overflow:clip;min-height:0;height:${h * k}px;margin-top:${mt * k}px;margin-bottom:${mb * k - gap * (1 - k)}px;padding-top:${pt * k}px;padding-bottom:${pb * k}px`
}

const FOCUSABLE = 'a[href]:not([tabindex="-1"]), button:not([disabled]), summary, input, select'

/** Focus inside a row that leaves goes to the same kind of control in the next row, else the one before, else the list's heading. */
export function handOffFocus(node, doc = document) {
  const at = doc.activeElement
  if (!at || !node.contains(at)) return
  const live = (el) => el && !el.inert && el.querySelector?.(FOCUSABLE)
  let to = node.nextElementSibling
  while (to && !live(to)) to = to.nextElementSibling
  if (!to) {
    to = node.previousElementSibling
    while (to && !live(to)) to = to.previousElementSibling
  }
  if (to) {
    const same = at.dataset.act ? to.querySelector(`[data-act="${at.dataset.act}"]:not([disabled])`) : null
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
