import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cached, peek, keep, generations, clearCache, noteWrite } from './cache.js'
import { api } from './api.js'
import { setSession } from './session-request.js'
import { resetUserState } from './user-state.js'

/** A promise the test settles by hand. */
function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const flush = () => new Promise((r) => setTimeout(r, 0))

// The API client's fetch, answered by the test: GETs from `reads`, writes with `write` (a deferred).
let reads
let write
beforeEach(() => {
  setSession({ session_id: 1, user: { id: 1 } })
  clearCache()
  reads = {}
  write = null
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    const body = init.method === 'GET' ? reads[url] : await write.promise
    return { ok: true, status: 200, json: async () => body, headers: new Headers() }
  }))
})
afterEach(() => vi.unstubAllGlobals())

describe('cached', () => {
  test('paints the cached value at once, then the fresh one when it differs', async () => {
    const shown = []
    keep('pub:a', { n: 1 })
    cached('pub:a', async () => ({ n: 2 }), { show: (v, o) => shown.push([v.n, o.cached]) })
    expect(shown).toEqual([[1, true]]) // synchronously, before any await
    await flush()
    expect(shown).toEqual([[1, true], [2, false]])
    expect(peek('pub:a')).toEqual({ n: 2 })
  })

  test('an unchanged refresh does not repaint', async () => {
    const show = vi.fn()
    keep('pub:a', { n: 1 })
    cached('pub:a', async () => ({ n: 1 }), { show })
    await flush()
    expect(show).toHaveBeenCalledTimes(1)
  })

  test('a miss shows only the fetched value; an abort shows nothing', async () => {
    const show = vi.fn()
    cached('pub:b', async () => ({ n: 1 }), { show })
    expect(show).not.toHaveBeenCalled()
    await flush()
    expect(show).toHaveBeenCalledWith({ n: 1 }, { cached: false })

    const late = deferred()
    const show2 = vi.fn()
    const stop = cached('pub:c', () => late.promise, { show: show2 })
    stop()
    late.resolve({ n: 9 })
    await flush()
    expect(show2).not.toHaveBeenCalled()
    expect(peek('pub:c')).toBeUndefined()
  })

  test('a failed refresh tells the page whether it is showing the cached value', async () => {
    const fail = vi.fn()
    keep('pub:a', { n: 1 })
    cached('pub:a', async () => { throw new Error('down') }, { show: () => {}, fail })
    cached('pub:z', async () => { throw new Error('down') }, { show: () => {}, fail })
    await flush()
    expect(fail.mock.calls.map(([e, o]) => [e.message, o.cached])).toEqual([['down', true], ['down', false]])
  })

  test('readers get their own copy', () => {
    keep('pub:a', { list: [1] })
    peek('pub:a').list.push(2)
    expect(peek('pub:a')).toEqual({ list: [1] })
  })

  test('a new user starts empty, and an old load cannot refill it', async () => {
    const late = deferred()
    keep('pub:a', { n: 1 })
    cached('me:q', () => late.promise, { show: () => {} })
    resetUserState()
    expect(peek('pub:a')).toBeUndefined()
    late.resolve({ mine: true })
    await flush()
    expect(peek('me:q')).toBeUndefined()
  })
})

describe('invalidation after /me writes', () => {
  test('a write drops every me: entry and keeps public ones', async () => {
    keep('me:show-queue', { shows: [1] })
    keep('me:title:movie:7:US', { x: 1 })
    keep('pub:charts:US:netflix:', { c: 1 })
    write = deferred()
    const p = api.addToWatchlist('movie', 7)
    // Gone as soon as the write is sent, so no page paints the state from before it.
    expect(peek('me:show-queue')).toBeUndefined()
    expect(peek('me:title:movie:7:US')).toBeUndefined()
    expect(peek('pub:charts:US:netflix:')).toEqual({ c: 1 })
    write.resolve({ state: { status: 'watchlist' } })
    await p
  })

  test('a load that overlaps a write is not cached (it may predate the write)', async () => {
    // Started before the write, answered after it was sent.
    reads['/api/v1/me/shows'] = { shows: ['before'] }
    const gens = generations()
    write = deferred()
    const p = api.markEpisodes(1, { scope: 'episode', season: 1, episode: 1 })
    expect(keep('me:show-queue', { shows: ['before'] }, gens)).toBeUndefined()

    // Started while the write is out, answered after it ended.
    const during = generations()
    write.resolve({ marked: 1 })
    await p
    expect(keep('me:show-queue', { shows: ['during'] }, during)).toBeUndefined()

    // Started after it: cached.
    expect(keep('me:show-queue', { shows: ['after'] }, generations())).toBeDefined()
    expect(peek('me:show-queue')).toEqual({ shows: ['after'] })
  })

  test('a failed write still drops me: entries', async () => {
    keep('me:show-queue', { shows: [1] })
    write = deferred()
    const p = api.deleteWatch(3)
    write.reject(new Error('offline'))
    await expect(p).rejects.toThrow('offline')
    expect(peek('me:show-queue')).toBeUndefined()
  })

  test('reads, public routes and sign-in do not invalidate', async () => {
    keep('me:show-queue', { shows: [1] })
    reads['/api/v1/me/shows'] = { shows: [2] }
    await api.showQueue()
    expect(peek('me:show-queue')).toEqual({ shows: [1] })
  })

  test('an optimistic watchlist change (library store) invalidates through the API', async () => {
    const { library } = await import('./library.svelte.js')
    keep('me:watchlist-insights:US:30:all', { charting: [] })
    write = deferred()
    const p = library.toggleWatchlist('movie', 7, { title: 'Dune' })
    await flush() // the store queues the send behind any earlier write to the title
    expect(library.get('movie', 7)?.status).toBe('watchlist') // shown before the reply
    expect(peek('me:watchlist-insights:US:30:all')).toBeUndefined()
    write.resolve({ state: { status: 'watchlist' }, title: { title: 'Dune' } })
    await p
  })

  test('a stale pre-write cached() read never overwrites live UI and re-reads post-write data', async () => {
    const shown = []
    const firstRead = deferred()
    let calls = 0
    cached('me:show:1:false', () => {
      calls++
      return calls === 1 ? firstRead.promise : Promise.resolve({ watched: true })
    }, { show: (v) => shown.push(v) })

    // A write starts and completes while the first read is still in flight.
    write = deferred()
    const p = api.markEpisodes(1, { scope: 'episode', season: 1, episode: 1 })
    write.resolve({ marked: 1 })
    await p

    // The pre-write read finally lands: it must not paint { watched: false }.
    firstRead.resolve({ watched: false })
    await flush()
    await flush()
    expect(shown).toEqual([{ watched: true }])
    expect(peek('me:show:1:false')).toEqual({ watched: true })
  })
})

describe('cached with last', () => {
  test('after a /me write, shows what was last on screen as stale, then the fresh value', async () => {
    reads['/api/v1/me/x'] = { n: 1 }
    const read = () => fetch('/api/v1/me/x', { method: 'GET' }).then((r) => r.json())
    cached('me:x', read, { show: () => {}, last: true })
    await flush()
    noteWrite()
    reads['/api/v1/me/x'] = { n: 2 }
    const seen = []
    cached('me:x', read, { show: (v, how) => seen.push([v.n, !!how.stale]), last: true })
    expect(seen).toEqual([[1, true]])
    await flush()
    expect(seen).toEqual([[1, true], [2, false]])
  })

  test('a failed read after that counts as uncached, and another user never sees it', async () => {
    cached('me:x', async () => ({ n: 1 }), { show: () => {}, last: true })
    await flush()
    noteWrite()
    const fail = vi.fn()
    cached('me:x', async () => { throw new Error('down') }, { show: () => {}, fail, last: true })
    await flush()
    expect(fail).toHaveBeenCalledWith(expect.any(Error), { cached: false })
    resetUserState()
    const show = vi.fn()
    cached('me:x', () => new Promise(() => {}), { show, last: true })
    expect(show).not.toHaveBeenCalled()
  })
})
