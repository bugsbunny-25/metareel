import { beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('./api.js', () => ({
  api: {
    addToWatchlist: vi.fn(),
    removeFromWatchlist: vi.fn(),
    setTitle: vi.fn(),
    clearTitle: vi.fn(),
    myTitle: vi.fn(),
    myTitles: vi.fn(),
  },
}))

const { api } = await import('./api.js')
const { library, offWatchlist, onWatchlist, applyReply } = await import('./library.svelte.js')
const { resetUserState } = await import('./user-state.js')

/** A promise the test settles by hand, to look at the state while a write is out. */
function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const tick = () => new Promise((r) => setTimeout(r, 0))
const reply = (state, title = {}) => ({ state, title: { title: 'Dune', poster_path: '/d.jpg', ...title } })

beforeEach(() => {
  vi.resetAllMocks()
  resetUserState()
})

describe('row helpers', () => {
  test('leaving the watchlist keeps a watched or favourite title', () => {
    // A watched one goes back to the status its watches give it.
    expect(offWatchlist({ tmdb_kind: 'movie', status: 'watchlist', watch_count: 2 })).toMatchObject({ status: 'completed', watchlist_position: null, watch_count: 2 })
    expect(offWatchlist({ tmdb_kind: 'tv', status: 'watchlist', watch_count: 2 })).toMatchObject({ status: 'watching' })
    expect(offWatchlist({ status: 'watchlist', favorite: true })).toMatchObject({ status: '' })
    expect(offWatchlist({ status: 'watchlist' })).toBeNull()
    expect(offWatchlist(null)).toBeNull()
  })
  test('a new watchlist row carries the title it was given', () => {
    expect(onWatchlist(null, 'movie', '7', { title: 'Dune', poster_path: '/d.jpg' })).toEqual({ tmdb_kind: 'movie', tmdb_id: 7, title: 'Dune', poster_path: '/d.jpg', status: 'watchlist' })
    expect(onWatchlist({ tmdb_kind: 'movie', tmdb_id: 7, title: 'Kept', watch_count: 1 }, 'movie', 7).title).toBe('Kept')
  })
  test('a reply without state removes the row', () => {
    expect(applyReply({ status: 'x' }, null)).toBeNull()
    expect(applyReply({ title: 'Old' }, { state: { status: 'watching' } })).toEqual({ title: 'Old', status: 'watching', poster_path: undefined })
  })
})

describe('toggleWatchlist', () => {
  test('shows the add at once, then the server state', async () => {
    const d = deferred()
    api.addToWatchlist.mockReturnValue(d.promise)
    const p = library.toggleWatchlist('movie', 7, { title: 'Dune', poster_path: '/d.jpg' })
    expect(library.get('movie', 7)).toMatchObject({ status: 'watchlist', title: 'Dune' })
    expect(library.pending.has('movie:7')).toBe(true)
    d.resolve(reply({ tmdb_kind: 'movie', tmdb_id: 7, status: 'watchlist', watchlist_position: 4 }))
    await expect(p).resolves.toBe(true)
    expect(library.get('movie', 7)).toMatchObject({ status: 'watchlist', watchlist_position: 4, title: 'Dune' })
    expect(library.pending.has('movie:7')).toBe(false)
  })

  test('rolls a failed add back and says so', async () => {
    api.addToWatchlist.mockRejectedValue(Object.assign(new Error('Network error'), { status: 0 }))
    const p = library.toggleWatchlist('movie', 7, { title: 'Dune' })
    expect(library.get('movie', 7)?.status).toBe('watchlist')
    await expect(p).rejects.toThrow('Network error. It wasn’t added to your watchlist.')
    expect(library.get('movie', 7)).toBeNull()
    expect(library.pending.size).toBe(0)
  })

  test('rolls a failed removal back to the full row', async () => {
    api.addToWatchlist.mockResolvedValue(reply({ tmdb_kind: 'tv', tmdb_id: 3, status: 'watchlist', watchlist_position: 1, watchlist_note: 'with Sam' }))
    await library.toggleWatchlist('tv', 3)
    const before = library.get('tv', 3)
    api.removeFromWatchlist.mockRejectedValue(Object.assign(new Error('Server error'), { status: 500 }))
    const p = library.toggleWatchlist('tv', 3)
    expect(library.get('tv', 3)).toBeNull() // gone at once
    const err = await p.catch((e) => e)
    expect(err.message).toBe('Server error. It’s still on your watchlist.')
    expect(err.status).toBe(500)
    expect(library.get('tv', 3)).toEqual(before) // note and position back
  })

  test('a removal leaves a watched title completed', async () => {
    api.setTitle.mockResolvedValue(reply({ tmdb_kind: 'movie', tmdb_id: 9, status: 'watchlist', watch_count: 1 }))
    await library.setState('movie', 9, { status: 'watchlist' })
    api.removeFromWatchlist.mockResolvedValue(null)
    await expect(library.toggleWatchlist('movie', 9)).resolves.toBe(false)
    expect(library.get('movie', 9)).toMatchObject({ status: 'completed', watch_count: 1 })
  })

  test('a double tap sends in order and ends on the last tap', async () => {
    const add = deferred()
    api.addToWatchlist.mockReturnValue(add.promise)
    api.removeFromWatchlist.mockResolvedValue(null)
    const first = library.toggleWatchlist('movie', 7, { title: 'Dune' })
    const second = library.toggleWatchlist('movie', 7)
    expect(library.get('movie', 7)).toBeNull() // the second tap shows at once too
    await tick()
    expect(api.removeFromWatchlist).not.toHaveBeenCalled() // waits for the add
    add.resolve(reply({ tmdb_kind: 'movie', tmdb_id: 7, status: 'watchlist' }))
    await expect(first).resolves.toBe(true)
    expect(library.get('movie', 7)).toBeNull() // the add's reply doesn't overwrite the newer guess
    await expect(second).resolves.toBe(false)
    expect(api.removeFromWatchlist).toHaveBeenCalledTimes(1)
    expect(library.get('movie', 7)).toBeNull()
    expect(library.pending.size).toBe(0)
  })

  test('when the later of two writes fails, the earlier confirmed one stays', async () => {
    api.addToWatchlist.mockResolvedValue(reply({ tmdb_kind: 'movie', tmdb_id: 7, status: 'watchlist', watchlist_position: 2 }))
    api.removeFromWatchlist.mockRejectedValue(new Error('Server error'))
    const first = library.toggleWatchlist('movie', 7)
    const second = library.toggleWatchlist('movie', 7)
    await first
    await expect(second).rejects.toThrow('Server error')
    expect(library.get('movie', 7)).toMatchObject({ status: 'watchlist', watchlist_position: 2 })
  })

  test('a reply after sign-out leaves the next user’s library alone', async () => {
    const d = deferred()
    api.addToWatchlist.mockReturnValue(d.promise)
    const p = library.toggleWatchlist('movie', 7)
    resetUserState()
    d.resolve(reply({ tmdb_kind: 'movie', tmdb_id: 7, status: 'watchlist' }))
    await p
    expect(library.get('movie', 7)).toBeNull()
  })
})

describe('setState', () => {
  test('shows the status at once and rolls back on failure', async () => {
    api.setTitle.mockResolvedValueOnce(reply({ tmdb_kind: 'tv', tmdb_id: 5, status: 'watching' }))
    await library.setState('tv', 5, { status: 'watching' })
    const d = deferred()
    api.setTitle.mockReturnValueOnce(d.promise)
    const p = library.setState('tv', 5, { status: 'on_hold' })
    expect(library.get('tv', 5).status).toBe('on_hold')
    d.reject(new Error('Refused'))
    await expect(p).rejects.toThrow('Refused. Nothing was changed.')
    expect(library.get('tv', 5).status).toBe('watching')
  })

  test('refresh doesn’t overwrite a write on its way', async () => {
    const d = deferred()
    api.setTitle.mockReturnValue(d.promise)
    const p = library.setState('tv', 5, { favorite: true })
    api.myTitle.mockResolvedValue(reply({ tmdb_kind: 'tv', tmdb_id: 5, favorite: false }))
    await library.refresh('tv', 5)
    expect(library.get('tv', 5).favorite).toBe(true)
    d.resolve(reply({ tmdb_kind: 'tv', tmdb_id: 5, favorite: true }))
    await p
    expect(library.get('tv', 5).favorite).toBe(true)
  })

  test('load does not overwrite an in-flight optimistic write', async () => {
    const loadPage = deferred()
    api.myTitles.mockReturnValue(loadPage.promise)
    const loading = library.load()
    const add = deferred()
    api.addToWatchlist.mockReturnValue(add.promise)
    const adding = library.toggleWatchlist('movie', 7, { title: 'Dune' })
    expect(library.get('movie', 7)?.status).toBe('watchlist')
    loadPage.resolve({ total: 1, titles: [{ tmdb_kind: 'tv', tmdb_id: 1, title: 'Other', status: 'watching' }] })
    await loading
    expect(library.get('movie', 7)?.status).toBe('watchlist') // preserved while in flight
    expect(library.get('tv', 1)?.status).toBe('watching')
    add.resolve(reply({ tmdb_kind: 'movie', tmdb_id: 7, status: 'watchlist' }))
    await adding
    expect(library.get('movie', 7)?.status).toBe('watchlist')
  })

  test('clear queues behind an in-flight write on the same title', async () => {
    const add = deferred()
    api.addToWatchlist.mockReturnValue(add.promise)
    api.clearTitle.mockResolvedValue(null)
    const first = library.toggleWatchlist('movie', 7, { title: 'Dune' })
    const second = library.clear('movie', 7)
    await tick()
    expect(api.clearTitle).not.toHaveBeenCalled()
    add.resolve(reply({ tmdb_kind: 'movie', tmdb_id: 7, status: 'watchlist' }))
    await first
    await second
    expect(api.clearTitle).toHaveBeenCalledTimes(1)
    expect(library.get('movie', 7)).toBeNull()
    expect(library.pending.size).toBe(0)
  })
})
