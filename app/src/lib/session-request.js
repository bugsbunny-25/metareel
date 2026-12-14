// The browser owns the HttpOnly cookie, including Set-Cookie on rotation.
// Keep a session identity so a delayed request cannot replay for another login.
let active = null
let checkedAt = 0
let pending = null
let latest = null
let onEnded = () => {}

export class SessionEndedError extends Error {
  constructor() {
    super('Your session ended. Sign in again.')
    this.status = 401
  }
}

export function onSessionEnded(fn) {
  onEnded = fn
}

export function setSession(session) {
  active = session?.user ? { id: session.session_id, user: session.user.id } : null
  checkedAt = active ? Date.now() : 0
  latest = null
}

async function refresh() {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12000)
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch('/api/v1/auth/refresh?view=session', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
      })
      if (res.status === 401) {
        const body = await res.json().catch(() => null)
        return { user: null, code: body?.code ?? 'invalid_token' }
      }
      if (res.status === 409 && !attempt && (await res.json()).code === 'token_rotated') {
        // Another tab won. Give its Set-Cookie time to arrive before retrying.
        await new Promise((resolve) => setTimeout(resolve, 200))
        continue
      }
      if (!res.ok) throw new Error(res.status === 429 ? 'Too many session checks. Try again shortly.' : 'Could not verify your session.')
      const data = await res.json()
      if (data?.user !== null && (!data?.user?.id || !data.session_id)) throw new Error('Invalid session response.')
      return data
    }
  } finally {
    clearTimeout(timer)
  }
}

// Failed network checks leave the existing session in place, with no freshness
// credit. The next foreground event tries again. Only a definitive answer ends it.
export function ensureSession({ opening = false, force = false } = {}) {
  if (pending) return pending
  if (!opening && (!active || (!force && checkedAt && Date.now() - checkedAt <= 300000))) return Promise.resolve()
  const before = active
  checkedAt = 0
  pending = refresh().then((data) => {
    if (before !== active) throw new SessionEndedError()
    if (opening) setSession(data)
    else if (!data.user || data.session_id !== before.id || data.user.id !== before.user) {
      setSession(null)
      onEnded(data.code)
      throw new SessionEndedError()
    }
    checkedAt = Date.now()
    return data
  }).finally(() => { pending = null })
  latest = pending
  return pending
}

export function watchSession(retryOpening) {
  const resume = () => {
    if (document.hidden) return
    if (!active) retryOpening()
    else void ensureSession().catch(() => {})
  }
  document.addEventListener('visibilitychange', resume)
  window.addEventListener('pageshow', resume)
  window.addEventListener('focus', resume)
  return () => {
    document.removeEventListener('visibilitychange', resume)
    window.removeEventListener('pageshow', resume)
    window.removeEventListener('focus', resume)
  }
}

export async function waitForSession() {
  const before = active
  if (pending) {
    try {
      await pending
    } catch (err) {
      // A temporary outage releases ordinary requests, but never replay a
      // refused write unless the re-check itself succeeded.
      if (!before || err instanceof SessionEndedError) throw err
    }
  }
  if (!active || (before && before !== active)) throw new SessionEndedError()
  return active
}

// JSON strings and File/Blob bodies can be sent again. The caller's original
// signal applies to the replay too, but never cancels the shared check.
export async function sessionFetch(url, init) {
  const owner = await waitForSession()
  if (owner !== active) throw new SessionEndedError()
  const sent = latest
  const response = await fetch(url, init)
  if (owner !== active) throw new SessionEndedError()
  if (response.status !== 401) return response
  // A late 401 joins even a completed check for this batch of requests.
  await (sent === latest ? ensureSession({ force: true }) : latest)
  if (owner !== active) throw new SessionEndedError()
  const replay = await fetch(url, init)
  if (owner !== active) throw new SessionEndedError()
  return replay
}
