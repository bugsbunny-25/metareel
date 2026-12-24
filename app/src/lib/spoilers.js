// What an episode may show before you've seen it (docs/design/app-spec.html, Episode with spoilers
// hidden). The one place for the rule in this app; the phone's is mobile/src/data/spoilers.ts.
// Both switches are account preferences: hide_spoilers is on unless turned off, hide_episode_names
// is off unless turned on. Until they're loaded, both count as on.
import { prefs } from './prefs.svelte.js'

export const hidesDetails = (p = prefs) => p.values.hide_spoilers !== false
export const hidesNames = (p = prefs) => !p.loaded || p.values.hide_episode_names === true

/** Ever watched means never hidden, also when you watch it again. */
const seen = (e) => (e?.watch_count ?? 0) > 0

/** Whether the picture, description and guest stars of an episode stay hidden. */
export const detailsHidden = (e, p) => hidesDetails(p) && !seen(e)

/** The episode's name, or "Episode 4" while names are hidden or when it has none. */
export function episodeName(e, p) {
  const n = `Episode ${e?.episode_number ?? ''}`.trim()
  return hidesNames(p) && !seen(e) ? n : e?.name || n
}
