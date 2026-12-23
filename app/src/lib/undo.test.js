import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { deletedLine, statusLine, UNDO_MS, watchedLine, watchInput } from './undo.js'
import { api } from './api.js'
import { library } from './library.svelte.js'
import { toasts } from './toast.svelte.js'
import { resetUserState } from './user-state.js'

const row = (over = {}) => ({ tmdb_kind: 'tv', tmdb_id: 5, title: 'Show', status: 'watching', watch_count: 1, ...over })
let server // the title's state as the server has it, or null
const undo = async (line = toasts.items[0]) => { await line.actions.find((a) => a.label === 'Undo').run() }

beforeEach(() => {
  vi.restoreAllMocks()
  resetUserState()
  server = row()
  library.byKey.set('tv:5', row())
  vi.spyOn(api, 'myTitle').mockImplementation(async () => ({ title: { title: 'Show' }, state: server }))
  vi.spyOn(api, 'setTitle').mockImplementation(async (_k, _i, patch) => ({ title: { title: 'Show' }, state: (server = { ...server, ...patch }) }))
  vi.spyOn(api, 'deleteWatch').mockResolvedValue(null)
})
afterEach(() => vi.useRealTimers())

describe('undo', () => {
  test('the line stays 6 seconds', () => {
    vi.useFakeTimers()
    watchedLine('S1 E2 watched.', 'tv', 5, [11], { status: 'watching' })
    vi.advanceTimersByTime(UNDO_MS - 1)
    expect(toasts.items).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(toasts.items).toHaveLength(0)
  })

  test('a tick: only the watches it stored go, and a status that fits is left alone', async () => {
    watchedLine('S1 E2 watched.', 'tv', 5, [11], { status: 'watching' })
    await undo()
    expect(api.deleteWatch.mock.calls).toEqual([[11]])
    expect(api.setTitle).not.toHaveBeenCalled()
  })

  test('the first tick of a show from the watchlist puts it back in its place', async () => {
    watchedLine('S1 E1 watched.', 'tv', 5, [11], { status: 'watchlist', watchlist_position: 3 })
    server = row({ status: '', watch_count: 0 })
    await undo()
    expect(api.setTitle).toHaveBeenCalledWith('tv', 5, { status: 'watchlist', watchlist_position: 3 })
  })

  test('undoing the earlier of two ticks leaves the status until the later one goes too', async () => {
    watchedLine('S1 E1 watched.', 'tv', 5, [11], { status: 'watchlist', watchlist_position: 3 })
    watchedLine('S1 E2 watched.', 'tv', 5, [12], { status: 'watching' })
    const [first, second] = [...toasts.items]
    await undo(first)
    expect(api.setTitle).not.toHaveBeenCalled()
    server = row({ status: '', watch_count: 0 })
    await undo(second)
    expect(api.setTitle).toHaveBeenCalledWith('tv', 5, { status: 'watchlist', watchlist_position: 3 })
  })

  test('refused: says so and offers Retry, which can still put the status back', async () => {
    watchedLine('S1 E1 watched.', 'tv', 5, [11], { status: 'watchlist', watchlist_position: 3 })
    server = row({ status: '', watch_count: 0 })
    api.deleteWatch.mockRejectedValueOnce(new Error('Server down.'))
    await undo()
    const line = toasts.items.at(-1)
    expect(line).toMatchObject({ kind: 'error', text: 'Couldn’t undo. Server down.' })
    // The watch did go, only the answer was lost.
    api.deleteWatch.mockRejectedValueOnce(Object.assign(new Error('not found'), { status: 404 }))
    await line.actions[0].run()
    expect(api.setTitle).toHaveBeenCalledTimes(1)
  })

  test('a removal from the watchlist returns to its place; an added title goes back to no status', async () => {
    statusLine('Removed.', 'tv', 5, row({ status: 'watchlist', watchlist_position: 2 }), { title: 'Show' })
    library.byKey.delete('tv:5')
    await undo()
    expect(api.setTitle).toHaveBeenLastCalledWith('tv', 5, { status: 'watchlist', watchlist_position: 2 })
    toasts.items.splice(0)
    statusLine('Added.', 'tv', 5, null)
    await undo()
    expect(api.setTitle).toHaveBeenLastCalledWith('tv', 5, { status: '' })
  })

  test('says nothing to the next user', async () => {
    let fail
    api.deleteWatch.mockReturnValue(new Promise((_, r) => (fail = r)))
    watchedLine('S1 E2 watched.', 'tv', 5, [11], { status: 'watching' })
    const done = undo()
    resetUserState()
    fail(new Error('late'))
    await done
    expect(toasts.items).toEqual([])
  })
})

describe('a deleted watch', () => {
  const w = { id: 9, tmdb_kind: 'movie', tmdb_id: '7', ended_at: '2026-07-01 20:00:00', time_precision: 'minute', tz: 'Europe/London', liked: false, rating: 8,
    tags: ['imax'], formats: [{ slug: 'imax', label: 'IMAX' }], content_aspect_ratio: 1.9, content_aspect_ratio_text: '1.90:1', screen_aspect_ratio: 1.43, watched_on: '2026-07-01', source: 'manual', title: 'Heat' }

  test('is sent again as it was', () => {
    const input = watchInput(w)
    expect(input).toMatchObject({ restore_id: 9, tmdb_id: '7', ended_at: '2026-07-01T20:00:00Z', rating: 8, tags: ['imax'], formats: ['imax'], content_aspect_ratio: '1.90:1', screen_aspect_ratio: '1.43', liked: false })
    for (const k of ['id', 'title', 'watched_on', 'source', 'started_at']) expect(input).not.toHaveProperty(k)
  })

  test('keeps one key through a retry, so it is never logged twice', async () => {
    const log = vi.spyOn(api, 'logWatch').mockRejectedValueOnce(new Error('timeout')).mockResolvedValue({ id: 10 })
    deletedLine('Watch deleted.', w, null)
    await undo()
    await toasts.items.at(-1).actions[0].run()
    expect(log).toHaveBeenCalledTimes(2)
    expect(log.mock.calls[0][0].client_key).toBeTruthy()
    expect(log.mock.calls[0][0].client_key).toBe(log.mock.calls[1][0].client_key)
  })
})
