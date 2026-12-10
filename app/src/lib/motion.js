// Motion for code that animates from JavaScript (Svelte transitions, timers). CSS uses the
// tokens directly and is turned off by the reduced-motion rule in app.css; Svelte's
// transitions run on the Web Animations API, which that rule doesn't reach, so they take
// their durations from here.
import { prefersReducedMotion } from 'svelte/motion'
import { cubicOut } from 'svelte/easing'

// Mirrors --dur-* in tokens.css, read from there when a document is available.
const FALLBACK = { fast: 120, base: 200, slow: 320 }

/** Max visible items to FLIP-animate at once; larger lists reorder instantly to avoid jank. */
export const FLIP_LIMIT = 80

/** A token duration in ms (`fast`, `base`, `slow`), or 0 when the user asks for reduced motion. */
export function duration(name, reduced = prefersReducedMotion.current) {
  if (reduced) return 0
  if (typeof document !== 'undefined') {
    const v = toMs(getComputedStyle(document.documentElement).getPropertyValue(`--dur-${name}`))
    if (v !== null) return v
  }
  return FALLBACK[name]
}

/** Options for Svelte's `animate:flip`: honours reduced motion and skips very large lists. */
export function flipOpts(count, limit = FLIP_LIMIT, reduced = prefersReducedMotion.current) {
  return { duration: count <= limit ? duration('slow', reduced) : 0, easing: cubicOut }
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
