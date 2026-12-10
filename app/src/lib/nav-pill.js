// Geometry helper for the primary navigation's sliding active-tab pill.

/**
 * Measures the active `[aria-current="page"]` link inside `nav` relative to
 * `nav`'s layout box. Returns `{ left, width, visible }`.
 */
export function measurePill(nav) {
  const active = nav?.querySelector?.('[aria-current="page"]')
  if (!active || !(active.offsetWidth > 0)) return { left: 0, width: 0, visible: false }
  return { left: active.offsetLeft, width: active.offsetWidth, visible: true }
}

/** True once the page has scrolled past a tiny jitter threshold for the header hairline. */
export const isScrolled = (scrollY, threshold = 4) => (Number(scrollY) || 0) > threshold
