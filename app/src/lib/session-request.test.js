import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { api } from './api.js'
import { sessionImage } from './session-image.js'
import { ensureSession, onSessionEnded, sessionFetch, SessionEndedError, setSession, watchSession } from './session-request.js'

const signedIn = { session_id: 42, user: { id: 3, username: 'alice', role: 'reader' } }
const refresh = '/api/v1/auth/refresh?view=session'
const reply = (status, body = {}) => Response.json(body, { status })
const refused = () => reply(401, { code: 'session_expired' })
let network, ended
beforeEach(() => {
  network = vi.fn()
  vi.stubGlobal('fetch', network)
  ended = vi.fn()
  onSessionEnded(ended)
  setSession(signedIn)
})
afterEach(() => {
  setSession(null)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('startup holds data, upload and image loads for one cookie check', async () => {
  setSession(null)
  const check = Promise.withResolvers()
  network.mockReturnValueOnce(check.promise).mockImplementation(async () => reply(200))
  const start = ensureSession({ opening: true })
  expect(ensureSession({ force: true })).toBe(start)
  const file = new Blob(['picture'], { type: 'image/jpeg' })
  const upload = api.uploadDiscImage(7, 'front', file)
  const read = api.countries()
  const node = { tagName: 'IMG', removeAttribute: vi.fn() }
  const image = sessionImage(node, '/api/v1/disc-images/abc.jpg')
  expect(network).toHaveBeenCalledTimes(1)
  expect(network).toHaveBeenCalledWith(refresh, expect.objectContaining({ method: 'POST', credentials: 'same-origin', cache: 'no-store' }))
  expect(node.src).toBeUndefined()
  check.resolve(reply(200, signedIn))
  await Promise.all([start, upload, read])
  expect(network).toHaveBeenCalledTimes(3)
  expect(network).toHaveBeenCalledWith(expect.stringContaining('/images?'), expect.objectContaining({ body: file }))
  expect(node.src).toBe('/api/v1/disc-images/abc.jpg')
  image.destroy()
})

test('an image keeps its picture when a refresh gives it the same URL', () => {
  const node = { tagName: 'IMG', removeAttribute: vi.fn() }
  const image = sessionImage(node, '/logos/imax.svg')
  node.removeAttribute.mockClear()
  image.update('/logos/imax.svg')
  expect(node.removeAttribute).not.toHaveBeenCalled()
  image.update('/logos/dolby.svg')
  expect(node.removeAttribute).toHaveBeenCalledWith('src')
  expect(node.src).toBe('/logos/dolby.svg')
})

test('foreground events share a check after five minutes and unsubscribe cleanly', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('window', new EventTarget())
  network.mockImplementation(async () => reply(200, signedIn))
  const stop = watchSession(vi.fn())
  window.dispatchEvent(new Event('focus'))
  expect(network).not.toHaveBeenCalled()
  vi.advanceTimersByTime(301000)
  document.dispatchEvent(new Event('visibilitychange'))
  window.dispatchEvent(new Event('pageshow'))
  await ensureSession()
  stop()
  vi.advanceTimersByTime(301000)
  window.dispatchEvent(new Event('focus'))
  expect(network).toHaveBeenCalledTimes(1)
})

test('a 401 burst, including late failures, rechecks once and replays writes at most once', async () => {
  const late = Promise.withResolvers()
  const checking = Promise.withResolvers()
  const counts = new Map()
  network.mockImplementation(async (url) => {
    if (url === refresh) return checking.promise
    counts.set(url, (counts.get(url) ?? 0) + 1)
    if (url === 'late' && counts.get(url) === 1) return late.promise
    if (url === 'queued') return reply(200)
    return refused()
  })
  const write = { method: 'POST', body: '{"value":1}' }
  const first = ['one', 'two', 'three'].map((url) => sessionFetch(url, write))
  const last = sessionFetch('late', write)
  await vi.waitFor(() => expect(network).toHaveBeenCalledTimes(5))
  const queued = sessionFetch('queued')
  expect(counts.has('queued')).toBe(false)
  checking.resolve(reply(200, signedIn))
  await Promise.all([...first, queued])
  late.resolve(refused())
  await last
  expect(network.mock.calls.filter(([url]) => url === refresh)).toHaveLength(1)
  expect([...counts.values()]).toEqual([2, 2, 2, 2, 1])
  expect(network.mock.calls.filter(([url, init]) => url === 'one' && init === write)).toHaveLength(2)
  expect(ended).not.toHaveBeenCalled()
})

test.each([401, 200])('ended session or a different tab login (%i) stops all queued work', async (status) => {
  const check = Promise.withResolvers()
  network.mockImplementation(async (url) => url === refresh ? check.promise : refused())
  const reads = [api.countries(), api.providers()]
  await vi.waitFor(() => expect(network).toHaveBeenCalledTimes(3))
  const queued = api.deleteWatch(1)
  check.resolve(status === 401 ? refused() : reply(200, { ...signedIn, session_id: 43 }))
  const results = await Promise.allSettled([...reads, queued])
  for (const r of results) expect(r.reason).toBeInstanceOf(SessionEndedError)
  expect(ended).toHaveBeenCalledTimes(1)
  await expect(api.countries()).rejects.toBeInstanceOf(SessionEndedError)
  expect(network).toHaveBeenCalledTimes(3)
})

test.each([0, 429, 503])('transient failure %i preserves sign-in and retries on resume', async (status) => {
  if (status) network.mockResolvedValueOnce(reply(status))
  else network.mockRejectedValueOnce(new Error('offline'))
  network.mockResolvedValueOnce(reply(200, signedIn))
  await expect(ensureSession({ force: true })).rejects.toThrow()
  await ensureSession()
  expect(network).toHaveBeenCalledTimes(2)
  expect(ended).not.toHaveBeenCalled()
})

test('a concurrent cookie rotation retries once and login failures bypass the gate', async () => {
  network.mockResolvedValueOnce(reply(409, { code: 'token_rotated' })).mockResolvedValueOnce(reply(200, signedIn))
  await ensureSession({ force: true })
  expect(network.mock.calls.map(([url]) => url)).toEqual([refresh, refresh])
  network.mockResolvedValueOnce(reply(401, { code: 'invalid_credentials', error: 'wrong password' }))
  await expect(api.login('alice', 'wrong')).rejects.toMatchObject({ status: 401 })
  expect(network).toHaveBeenCalledTimes(3)
  expect(ended).not.toHaveBeenCalled()
})
