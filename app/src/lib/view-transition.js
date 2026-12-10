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
  // skipTransition() before the transition starts rejects vt.ready with AbortError.
  vt.ready?.catch?.(() => {})
  const opts = { capture: true }
  let at = null // where a primary, unmodified press started during the fade
  let finished = false
  let clickTimer = null
  const stopClick = () => {
    clearTimeout(clickTimer)
    clickTimer = null
    doc.removeEventListener('click', click, opts)
  }
  const press = (e) => {
    const primary = e.button === undefined || e.button === 0
    const unmodified = !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey
    at = primary && unmodified ? { x: e.clientX, y: e.clientY } : null
    vt.skipTransition()
  }
  const key = () => vt.skipTransition()
  // The click of that press: its target is <html> (where the press began), so send it on.
  const click = (e) => {
    const origin = at
    at = null
    if (finished) stopClick()
    if (!origin || e.target !== doc.documentElement) return
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    // Ignore drags: only replay when released near where the press started.
    if (e.clientX !== undefined && e.clientY !== undefined && Math.hypot(e.clientX - origin.x, e.clientY - origin.y) > 10) return
    const el = doc.elementFromPoint(origin.x, origin.y)?.closest?.(CONTROLS)
    if (!el) return
    e.preventDefault()
    e.stopPropagation()
    el.click()
  }
  doc.addEventListener('pointerdown', press, opts)
  doc.addEventListener('keydown', key, opts)
  doc.addEventListener('click', click, opts)
  const done = () => {
    finished = true
    doc.removeEventListener('pointerdown', press, opts)
    doc.removeEventListener('keydown', key, opts)
    // The click comes on release, after the fade has been skipped: listen briefly until then.
    if (at) clickTimer = setTimeout(() => { at = null; stopClick() }, 1000)
    else stopClick()
  }
  vt.finished.then(done, done)
  return vt
}

const CONTROLS = 'a[href], button, summary, label, input, select, textarea, [role="button"], [role="tab"], [role="option"], [tabindex]'
