// The two spoiler switches (Settings and setup). A switch moves at once and goes back, with Retry,
// if it wasn't saved.
import { prefs, updatePrefs } from './prefs.svelte.js'
import { detailsHidden } from './spoilers.js'
import { toast } from './toast.svelte.js'
import { onUserReset, userGeneration } from './user-state.js'

const guess = $state({})
onUserReset(() => { for (const k of Object.keys(guess)) delete guess[k] })

export const SPOILERS = [
  ['hide_spoilers', 'Hide pictures and descriptions', 'Guest stars too'],
  ['hide_episode_names', 'Hide episode names', 'Shows “Episode 4” instead'],
]
/** Whether a switch is on, counting a change on its way. */
export const spoilerPref = (key) => guess[key] ?? (key === 'hide_spoilers' ? prefs.values.hide_spoilers !== false : !!prefs.values[key])

export async function setSpoilerPref(key, on) {
  const gen = userGeneration()
  guess[key] = on
  try {
    await updatePrefs({ [key]: on })
  } catch (err) {
    if (gen === userGeneration()) toast(`Your setting wasn’t saved. ${err.message}`, 'error', { actions: [{ label: 'Retry', run: () => setSpoilerPref(key, on) }] })
  } finally {
    if (gen === userGeneration() && guess[key] === on) delete guess[key]
  }
}
