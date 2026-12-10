import { describe, expect, test, vi } from 'vitest'
import { EpisodeWrites, withTicks, epKey } from './episode-writes.svelte.js'

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const ep = (season, episode, watch_count = 0) => ({ season_number: season, episode_number: episode, watch_count, last_watched_at: null })
const show = (marked = []) => {
  const seasons = [0, 1].map((n) => {
    const episodes = [1, 2, 3].map((e) => ep(n, e, marked.includes(epKey(n, e)) ? 1 : 0))
    return { season_number: n, total_episodes: 3, watched_episodes: episodes.filter((e) => e.watch_count).length, episodes }
  })
  const watched = seasons[1].watched_episodes
  return { title: { title: 'Severance' }, seasons, progress: { watched_episodes: watched, aired_episodes: 3, percent: Math.round((watched / 3) * 100) } }
}

describe('withTicks', () => {
  test('shows ticks on their way as watched, with the counts', () => {
    const v = withTicks(show(['1:1']), new Set(['1:2']), 'now')
    expect(v.seasons[1].episodes[1]).toMatchObject({ watch_count: 1, last_watched_at: 'now' })
    expect(v.seasons[1].watched_episodes).toBe(2)
    expect(v.progress).toMatchObject({ watched_episodes: 2, percent: 67 })
  })
  test('an episode the server already counts is not counted twice', () => {
    const v = withTicks(show(['1:2']), new Set(['1:2']))
    expect(v.seasons[1].watched_episodes).toBe(1)
    expect(v.progress.watched_episodes).toBe(1)
  })
  test('specials move their season, not the overall progress', () => {
    const v = withTicks(show(), new Set(['0:1']))
    expect(v.seasons[0].watched_episodes).toBe(1)
    expect(v.progress.watched_episodes).toBe(0)
  })
  test('nothing on its way leaves the payload as it is', () => {
    const d = show()
    expect(withTicks(d, new Set())).toBe(d)
    expect(withTicks(null, new Set(['1:1']))).toBeNull()
  })
})

describe('EpisodeWrites', () => {
  test('a tick shows at once and the reply replaces it', async () => {
    let data = show()
    const w = new EpisodeWrites((res) => (data = res), vi.fn())
    const d = deferred()
    const p = w.tick(1, 1, () => d.promise)
    expect(withTicks(data, w.ticking).seasons[1].episodes[0].watch_count).toBe(1)
    d.resolve(show(['1:1']))
    await p
    expect(w.ticking.size).toBe(0)
    expect(withTicks(data, w.ticking).seasons[1].episodes[0].watch_count).toBe(1)
  })

  test('a failed tick goes back to unwatched and rejects', async () => {
    const data = show()
    const shown = vi.fn()
    const w = new EpisodeWrites(shown, vi.fn())
    const p = w.tick(1, 2, () => Promise.reject(new Error('Network error')))
    expect(withTicks(data, w.ticking).seasons[1].episodes[1].watch_count).toBe(1)
    await expect(p).rejects.toThrow('Network error')
    expect(withTicks(data, w.ticking).seasons[1].episodes[1].watch_count).toBe(0)
    expect(shown).not.toHaveBeenCalled()
  })

  test('ticking one episode leaves the others free, queues writes in order, and ignores a duplicate tap', async () => {
    const shown = []
    const w = new EpisodeWrites((res) => shown.push(res), vi.fn())
    const a = deferred()
    const send1 = vi.fn(() => a.promise)
    const p1 = w.tick(1, 1, send1)
    expect(await w.tick(1, 1, send1)).toBeNull()
    const send2 = vi.fn(() => Promise.resolve(show(['1:1', '1:2'])))
    const p2 = w.tick(1, 2, send2) // shows immediately while waiting for the first write
    expect(w.ticking.has('1:1')).toBe(true)
    expect(w.ticking.has('1:2')).toBe(true)
    expect(w.busy.size).toBe(0)
    await Promise.resolve()
    expect(send1).toHaveBeenCalledTimes(1)
    expect(send2).not.toHaveBeenCalled() // waits for the first write so replies stay in commit order
    a.resolve(show(['1:1']))
    await p1
    await p2
    expect(send2).toHaveBeenCalledTimes(1)
    expect(shown).toEqual([show(['1:1']), show(['1:1', '1:2'])])
    expect(w.ticking.size).toBe(0)
  })

  test('a failed first tick still lets a queued second tick succeed', async () => {
    let data = show()
    const w = new EpisodeWrites((res) => (data = res), vi.fn())
    const first = deferred()
    const p1 = w.tick(1, 1, () => first.promise)
    const p2 = w.tick(1, 2, () => Promise.resolve(show(['1:2'])))
    first.reject(new Error('Network error'))
    await expect(p1).rejects.toThrow('Network error')
    await p2
    expect(data.seasons[1].episodes[0].watch_count).toBe(0)
    expect(data.seasons[1].episodes[1].watch_count).toBe(1)
    expect(w.ticking.size).toBe(0)
  })

  test('replies with a payload are shown; others re-read the show', async () => {
    const shown = vi.fn()
    const reload = vi.fn()
    const w = new EpisodeWrites(shown, reload)
    await w.tick(1, 1, () => Promise.resolve(show(['1:1'])))
    expect(shown).toHaveBeenCalledTimes(1)
    await w.run('all', () => Promise.resolve({ marked: 2 }))
    expect(reload).toHaveBeenCalledTimes(1)
  })

  test('a bulk write is busy on its own control only, and clears on failure', async () => {
    const w = new EpisodeWrites(vi.fn(), vi.fn())
    const d = deferred()
    const p = w.run('season:1', () => d.promise)
    expect(w.busy.has('season:1')).toBe(true)
    expect(w.busy.has('all')).toBe(false)
    expect(await w.run('season:1', vi.fn())).toBeNull() // no second send while busy
    d.reject(new Error('Refused'))
    await expect(p).rejects.toThrow('Refused')
    expect(w.busy.size).toBe(0)
  })
})
