// Motion helpers for the admin console. Svelte transitions and animate:flip run
// on the Web Animations API / JS ticks and ignore the CSS prefers-reduced-motion
// rule in app.css, so every duration goes through here.
import { prefersReducedMotion } from 'svelte/motion'
import { cubicOut } from 'svelte/easing'

/** Max table rows to FLIP / enter-animate at once; 100–200 row pages stay instant. */
export const FLIP_LIMIT = 80

/** Returns `ms` when motion is allowed, or 0 under prefers-reduced-motion. */
export function duration(ms, reduced = prefersReducedMotion.current) {
  return reduced ? 0 : ms
}

/** Options for Svelte's `animate:flip` on sortable/filterable tables. */
export function flipOpts(count, limit = FLIP_LIMIT, reduced = prefersReducedMotion.current) {
  return { duration: count <= limit ? duration(220, reduced) : 0, easing: cubicOut }
}

/** Paging direction for directional row transitions: +1 next, -1 previous, 0 none. */
export function pageDirection(prev, next) {
  if (!Number.isFinite(prev) || !Number.isFinite(next) || prev === next) return 0
  return next > prev ? 1 : -1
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

/** Subtle row entrance on sorting, paging or filtering (skipped on huge pages and initial mount). */
export function rowEnter(node, { count = 0, dir = 0, animate = true, limit = FLIP_LIMIT, reduced = prefersReducedMotion.current } = {}) {
  if (!animate || count > limit) return { duration: 0 }
  const d = duration(160, reduced)
  if (!d) return { duration: 0 }
  return {
    duration: d,
    easing: cubicOut,
    css: (t, u) =>
      dir
        ? `opacity: ${t}; transform: translateX(${dir * 10 * u}px)`
        : `opacity: ${t}; transform: translateY(${4 * u}px)`,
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
