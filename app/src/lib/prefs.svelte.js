// The user's saved preferences (GET/PUT /me/preferences): they follow the user to every device.
// country/provider are the defaults a new device opens with; currency and screen_unit prefill
// the log form; stale_days is applied by the server to the Up next stages.
import { api } from './api.js'
import { hasOwnScope, setScope } from './scope.svelte.js'
import { onUserReset, userGeneration } from './user-state.js'

export const prefs = $state({ loaded: false, values: {}, updatedAt: null })

onUserReset(() => {
  prefs.loaded = false
  prefs.values = {}
  prefs.updatedAt = null
})

export async function loadPrefs() {
  const gen = userGeneration()
  const r = await api.preferences()
  if (gen !== userGeneration()) return // signed out meanwhile
  prefs.values = r.preferences ?? {}
  prefs.updatedAt = r.updated_at ?? null
  prefs.loaded = true
  // A browser that never picked a country opens on the user's default. It isn't saved as
  // the browser's own choice, so the next user to sign in here gets their default instead.
  if (!hasOwnScope() && prefs.values.country) {
    setScope({ country: prefs.values.country, ...(prefs.values.provider ? { provider: prefs.values.provider } : {}) }, { own: false })
  }
}

export async function savePrefs(values) {
  const gen = userGeneration()
  const r = await api.setPreferences(values)
  if (gen !== userGeneration()) return values
  prefs.values = r.preferences ?? {}
  prefs.updatedAt = r.updated_at ?? null
  return prefs.values
}

/** Change some preferences, keeping the rest (PUT replaces them as a whole). */
export const updatePrefs = (patch) => savePrefs({ ...prefs.values, ...patch })
