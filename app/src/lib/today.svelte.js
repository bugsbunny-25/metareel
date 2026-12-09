// Today's local date (YYYY-MM-DD) as reactive state. It rolls over at local midnight, and is
// checked again whenever the tab becomes visible or the window gets focus (a sleeping laptop
// or a background tab can miss the timer). Use it for "today" defaults and comparisons in
// components that stay mounted; a date the user picked stays as they picked it.
import { localDay } from './dates.js'

const state = $state({ day: localDay() })
let timer

/** Re-read the date (now: for tests) and schedule the next check just after midnight. */
export function refreshToday(now = new Date()) {
  const day = localDay(now)
  if (day !== state.day) state.day = day
  clearTimeout(timer)
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  timer = setTimeout(() => refreshToday(), midnight - now + 500)
}

/** Today's local YYYY-MM-DD; reactive in $derived, $effect and markup. */
export const currentDay = () => state.day

refreshToday()
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshToday() })
window.addEventListener('focus', () => refreshToday())
