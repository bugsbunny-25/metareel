// "Add to a list" for one title, opened from any menu (components/AddToList.svelte, mounted once by
// the shell).
import { onUserReset } from './user-state.js'

/** target: { kind, id, title, poster } or null when closed. */
export const picker = $state({ target: null })
onUserReset(() => (picker.target = null))

export const pickLists = (target) => (picker.target = target)
