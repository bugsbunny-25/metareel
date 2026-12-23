// Who is signed in. The app needs a user: tracking routes refuse anything else,
// and the chart routes accept the same session cookie.
import { api } from './api.js'
import { ensureSession, onSessionEnded, setSession } from './session-request.js'
import { toast } from './toast.svelte.js'
import { resetUserState } from './user-state.js'
import { navigate } from './router.svelte.js'
import { crossFade } from './view-transition.js'

export const session = $state({ ready: false, user: null, error: '', notice: '' })

function sessionNotice(code) {
  return code === 'session_expired' ? 'Your session expired. Sign in again.' : 'Your session ended. Sign in again.'
}

export async function loadSession() {
  session.ready = false
  session.error = ''
  try {
    const s = await ensureSession({ opening: true })
    session.user = s.user ?? null
    session.notice = s.code ? sessionNotice(s.code) : ''
  } catch (err) {
    session.error = err.message
  } finally {
    session.ready = true
  }
}

export async function signIn(username, password) {
  const res = await api.login(username, password)
  session.notice = ''
  setSession(res)
  // Home fades in over the sign-in form.
  crossFade(() => { session.user = res.user ?? null })
  return res.user ?? null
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
  setSession(null)
  session.user = null
  resetUserState()
}

// Only clear user state after the shared check confirms the session ended.
onSessionEnded((code) => {
  session.notice = sessionNotice(code)
  if (session.user) endSession()
})
