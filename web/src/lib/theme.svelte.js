// The theme preference is shared with the user app (app/src/lib/theme.svelte.js): both apps are
// on one origin and read the same key, which holds 'light', 'dark' or 'system'. Here a missing
// or unknown value means 'system' (the console follows the OS until toggled); the user app
// defaults to dark instead. data-theme only ever gets the resolved 'light' or 'dark'.
// index.html runs the same resolution inline before first paint.
const KEY = 'metareel.theme'

function initial() {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' ? v : 'system'
  } catch {
    return 'system'
  }
}

const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null

/** mode: what was chosen; effective: what is showing ('light' | 'dark'). */
export const theme = $state({ mode: initial(), effective: 'light' })

function apply() {
  theme.effective = theme.mode === 'system' ? (media?.matches ? 'dark' : 'light') : theme.mode
  document.documentElement.dataset.theme = theme.effective
}
apply()
media?.addEventListener('change', () => theme.mode === 'system' && apply())

// The top-bar button flips between light and dark; 'system' is chosen in the user app's Settings.
export function toggleTheme() {
  theme.mode = theme.effective === 'dark' ? 'light' : 'dark'
  apply()
  try {
    localStorage.setItem(KEY, theme.mode)
  } catch {
    // storage blocked: the choice lasts for this visit only
  }
}
