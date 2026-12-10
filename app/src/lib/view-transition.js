// A cross-fade between pages with the View Transitions API, as an enhancement: browsers
// without it, reduced motion, a hidden tab, or a page whose code hasn't loaded yet (it would
// fade to blank) just switch as before. The new page is in the DOM when the fade starts: it
// paints from the read cache (lib/cache.js) or shows its own reserved loading layout.
// Any pointer or key press during the fade ends it at once, so it never holds up input. While
// a view transition runs the browser sends pointer events to <html> (the page under the fade
// isn't hit-tested), so a click that started during the fade would be lost: it is passed on
// to the control under the pointer once the fade is gone.
import { tick } from 'svelte'
import { prefersReducedMotion } from 'svelte/motion'

/** Whether a cross-fade may run now. */
export function canCrossFade(doc = globalThis.document, reduced = prefersReducedMotion.current) {
  return !!doc?.startViewTransition && !reduced && !doc.hidden
}

/**
 * Run update() (it changes the route) inside a view transition when canCrossFade(), else
 * straight away. The snapshot of the new page is taken once Svelte has rendered it (two ticks:
 * the route change, then the effects it starts, such as the scroll restore).
 */
export function crossFade(update, doc = globalThis.document, reduced = prefersReducedMotion.current) {
  if (!canCrossFade(doc, reduced)) {
    update()
    return null
  }
  const vt = doc.startViewTransition(async () => {
    update()
    await tick()
    await tick()
  })
  const opts = { capture: true }
  let at = null // where a press started during the fade
  const press = (e) => {
    at = { x: e.clientX, y: e.clientY }
    vt.skipTransition()
  }
  const key = () => vt.skipTransition()
  // The click of that press: its target is <html> (where the press began), so send it on.
  const click = (e) => {
    if (!at || e.target !== doc.documentElement) return
    const { x, y } = at
    at = null
    const el = doc.elementFromPoint(x, y)?.closest?.(CONTROLS)
    if (!el) return
    e.preventDefault()
    e.stopPropagation()
    el.click()
  }
  doc.addEventListener('pointerdown', press, opts)
  doc.addEventListener('keydown', key, opts)
  doc.addEventListener('click', click, opts)
  const done = () => {
    doc.removeEventListener('pointerdown', press, opts)
    doc.removeEventListener('keydown', key, opts)
    // The click comes on release, after the fade has been skipped: listen until then.
    if (at) setTimeout(() => doc.removeEventListener('click', click, opts), 1000)
    else doc.removeEventListener('click', click, opts)
  }
  vt.finished.then(done, done)
  return vt
}

const CONTROLS = 'a[href], button, summary, label, input, select, textarea, [role="button"], [role="tab"], [role="option"], [tabindex]'
