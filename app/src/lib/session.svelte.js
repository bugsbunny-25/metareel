// Who is signed in. The app needs a user: tracking routes refuse anything else,
// and the chart routes accept the same session cookie.
import { api, setUnauthorizedHandler } from './api.js'
import { toast } from './toast.svelte.js'
import { resetUserState } from './user-state.js'
import { navigate } from './router.svelte.js'

export const session = $state({ ready: false, user: null, error: '' })

export async function loadSession() {
  try {
    const s = await api.session()
    session.user = s.user ?? null
    session.error = ''
  } catch (err) {
    session.error = err.message
  } finally {
    session.ready = true
  }
}

export async function signIn(username, password) {
  const res = await api.login(username, password)
  session.user = res.user ?? null
  return session.user
}

export async function signOut() {
  try {
    await api.logout()
  } catch (err) {
    // Rate limited: the server kept the session and its cookie, so signing out only here
    // would leave it signed in for the next person at this browser. Stay signed in and
    // say when to try again.
    if (err.status === 429) {
      toast(`Couldn’t sign out. ${err.message}`, 'error')
      return
    }
    // Offline or the server is down: still sign out here; the cookie expires on its own.
    console.warn('logout request failed', err)
  }
  endSession()
  // The page may be the last user's own (a watch, a disc); the next one starts at Home.
  // A session that merely expires keeps its URL, so signing back in returns there.
  navigate('/')
}

// Clearing the user unmounts the signed-in shell (and with it every page's own state);
// resetUserState empties the module-level stores the shell doesn't own.
function endSession() {
  session.user = null
  resetUserState()
}

// A 401 from a data route means the session ended (expired or revoked): show the
// sign-in screen, and forget that user's data as on a sign-out.
setUnauthorizedHandler(() => {
  if (session.user) endSession()
})
