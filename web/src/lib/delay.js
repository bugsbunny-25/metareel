// Loading placeholders (skeletons, spinners, "Loading…") wait a moment before they show, as
// in the user app (app/src/lib/motion.js): a read that answers quickly shows nothing extra,
// so a fast page or a poll doesn't flash one. Components/Delayed.svelte applies it.

/** How long a read may take before its placeholder appears, in ms. */
export const SKELETON_DELAY = 250

/** Calls fn once ms have passed (at once for 0); the returned function cancels it (an $effect's teardown). */
export function after(ms, fn) {
  if (ms <= 0) {
    fn()
    return () => {}
  }
  const t = setTimeout(fn, ms)
  return () => clearTimeout(t)
}
