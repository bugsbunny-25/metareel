import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { ShowQueue, bumped } from './show-queue.svelte.js'
import { api } from './api.js'
import * as shows from './shows.js'
import { clearCache } from './cache.js'
import { toasts } from './toast.svelte.js'
import { resetUserState } from './user-state.js'

vi.mock('./shows.js', async (real) => ({ ...(await real()), markWatched: vi.fn() }))

const row = (id, episode, over = {}) => ({ tmdb_id: id, title: `Show ${id}`, aired_episodes: 10, watched_episodes: episode ? episode - 1 : 10, percent: episode ? (episode - 1) * 10 : 100, next_episode: episode ? { season_number: 1, episode_number: episode } : null, ...over })
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return { promise, resolve, reject } }

let answers, q, stop
beforeEach(async () => {
  vi.useFakeTimers()
  resetUserState()
  clearCache()
  answers = [{ shows: [row(1, 3), row(2, 5)] }]
  vi.spyOn(api, 'showQueue').mockImplementation(async () => structuredClone(answers.length > 1 ? answers.shift() : answers[0]))
  q = new ShowQueue()
  // Effects don't run here (the server build of Svelte): this is what the page's does.
  stop = q.load()
  q.reload = () => { stop(); stop = q.load() }
  await vi.advanceTimersByTimeAsync(0)
})
afterEach(() => { stop(); vi.restoreAllMocks(); vi.useRealTimers() })
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms)
const first = () => q.shows[0]

describe('ShowQueue', () => {
  test('a tick shows at once, stays 280 ms from the tap, then the next episode comes in', async () => {
    shows.markWatched.mockResolvedValue({})
    void q.tick(first())
    expect(q.ticked(first())).toBe(true)
    expect(first()).toMatchObject({ percent: 30, next_episode: { episode_number: 3 } })
    answers = [{ shows: [row(1, 4), row(2, 5)] }]
    await settle(200)
    expect(q.ticked(first())).toBe(true)
    await settle(100)
    expect(q.ticked(first())).toBe(false)
    expect(first().next_episode.episode_number).toBe(4)
  })

  test('a second tap while it saves sends nothing', async () => {
    shows.markWatched.mockClear().mockReturnValue(new Promise(() => {}))
    void q.tick(first())
    void q.tick(first())
    expect(shows.markWatched).toHaveBeenCalledTimes(1)
  })

  test('refused: goes back to how it was, with the row marked failed', async () => {
    shows.markWatched.mockRejectedValue(new Error('down'))
    await q.tick(first())
    expect(q.mark(first())).toMatchObject({ state: 'failed', error: 'down' })
    expect(q.ticked(first())).toBe(false)
    expect(first().percent).toBe(20)
  })

  test('a queue read before a slow tick was saved does not take the tick back', async () => {
    const w = deferred()
    shows.markWatched.mockReturnValue(w.promise)
    void q.tick(first())
    q.reload()
    await settle(500)
    expect(q.ticked(first())).toBe(true)
    answers = [{ shows: [row(1, 4), row(2, 5)] }]
    w.resolve({})
    await settle(500)
    expect(first().next_episode.episode_number).toBe(4)
  })

  test('two rows ticked one after the other each keep their tick until their own reply', async () => {
    const a = deferred(), b = deferred()
    shows.markWatched.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise)
    void q.tick(q.shows[0])
    void q.tick(q.shows[1])
    answers = [{ shows: [row(1, 4), row(2, 5)] }]
    a.resolve({})
    await settle(400)
    expect(q.ticked(q.shows[0])).toBe(false)
    expect(q.saving(q.shows[1])).toBe(true)
  })

  test('a show with nothing left says so for 650 ms, then leaves', async () => {
    shows.markWatched.mockResolvedValue({})
    void q.tick(first())
    answers = [{ shows: [row(2, 5)] }]
    await settle(300)
    expect(q.mark({ tmdb_id: 1 }).state).toBe('finished')
    await settle(640)
    expect(q.shows).toHaveLength(1)
    expect(first().tmdb_id).toBe(2)
  })

  test('a watch logged from a row ticks it only when it is the row’s own episode', () => {
    q.follow(first()).onsent({ season_number: 1, episode_number: 1 })
    expect(q.ticked(first())).toBe(false)
    const mine = q.follow(first())
    mine.onsent({ season_number: 1, episode_number: 3, rating: 8 })
    expect(q.mark(first())).toMatchObject({ state: 'saving', rating: 8 })
    mine.onfailed()
    expect(q.ticked(first())).toBe(false)
  })

  test('refused after you left the page, a line says so instead', async () => {
    const w = deferred()
    shows.markWatched.mockReturnValue(w.promise)
    const sent = q.tick(first())
    stop()
    w.reject(new Error('down'))
    await sent
    expect(toasts.items[0].text).toBe('Show 1: S1 E3 wasn’t marked watched.')
    expect(toasts.items[0].actions[0].label).toBe('Retry')
  })
})

test('bumped never goes past what has aired', () => {
  expect(bumped(row(1, null)).percent).toBe(100)
})
