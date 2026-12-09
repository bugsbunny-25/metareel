// Per-user client state is reset in one place when the user changes (sign-out, or a 401
// that ends the session), so the next account in the same tab never sees the last one's.
// Every module that keeps the signed-in user's data registers a reset here; nothing else
// has to remember to clear it.
const resets = new Set()
let generation = 0

/** Run fn whenever the signed-in user goes away. */
export function onUserReset(fn) {
  resets.add(fn)
}

/**
 * The current user generation. A loader reads it before awaiting and drops its result
 * if it changed meanwhile, so a request from the previous user can't refill a store.
 */
export const userGeneration = () => generation

export function resetUserState() {
  generation++
  for (const fn of resets) {
    try {
      fn()
    } catch (err) {
      console.warn('user state reset failed', err)
    }
  }
}
