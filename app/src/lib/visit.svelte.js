// One visit to Home: the pick on the card and those passed over. It ends after 30 minutes in the
// background, and then what was passed over may be offered again.
import { onUserReset } from './user-state.js'

const AWAY = 30 * 60_000
export const visit = $state({ at: null, passed: [] })
export function newVisit() {
  visit.at = null
  visit.passed = []
}
/** "Something else", or a film you just logged. */
export function passOver(key) {
  visit.at = null
  visit.passed = [...visit.passed, key]
}
onUserReset(newVisit)
let left = 0
document.addEventListener('visibilitychange', () => {
  if (document.hidden) left = Date.now()
  else if (left && Date.now() - left > AWAY) newVisit()
})
