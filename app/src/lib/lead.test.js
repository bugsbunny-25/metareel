import { describe, expect, it } from 'vitest'
import { choosePick, leadPicks, pickFacts } from './lead.js'

const today = '2026-12-24'
const ep = (n, air_date) => ({ season_number: 1, episode_number: n, air_date })
const show = (id, over = {}) => ({ tmdb_id: id, title: `Show ${id}`, stage: 'watching', next_episode: ep(2, '2026-01-01'), last_watched_at: '2026-12-20T12:00:00Z', ...over })
const film = (id, over = {}) => ({ tmdb_id: id, tmdb_kind: 'movie', status: 'watchlist', title: `Film ${id}`, ...over })
const on = (id, mine = true) => ({ tmdb_kind: 'movie', tmdb_id: String(id), on_my_services: mine, provider_name: 'Netflix' })

describe('leadPicks', () => {
  it('puts a just aired episode before the show ticked last, then films you can stream', () => {
    const picks = leadPicks({ today, shows: [show(1, { last_watched_at: '2026-12-23T12:00:00Z' }), show(2, { next_episode: ep(5, '2026-12-23') })], watchlist: [film(3), film(4)], streaming: [on(4), on(3, false)] })
    expect(picks.map((p) => p.key)).toEqual(['tv:2', 'tv:1', 'movie:4'])
    expect(picks[0].reason).toBe('New episode · aired yesterday')
  })
  it('leaves out paused shows, films not out yet and those you have seen', () => {
    expect(leadPicks({ today, shows: [show(1, { stage: 'on_hold' })], watchlist: [film(2, { release_date: '2027-02-01' }), film(3, { status: 'completed' })], streaming: [on(2), on(3)] })).toEqual([])
  })
})

it('keeps the pick on the card, and never comes back to one passed over', () => {
  const picks = [{ key: 'a' }, { key: 'b' }, { key: 'c', spare: true }]
  expect(choosePick(picks, { at: 'b', passed: [] }).pick.key).toBe('b')
  expect(choosePick(picks, { at: null, passed: ['a'] })).toEqual({ pick: picks[1], more: false })
  expect(choosePick(picks, { at: null, passed: ['a', 'b'] }).pick).toBeNull()
})

it('says what it is', () => {
  expect(pickFacts({ kind: 'movie', runtime: 157, service: 'Netflix' }, { imdb: 8.2 })).toBe('2 h 37 m · IMDb 8.2 · on Netflix')
  expect(pickFacts({ kind: 'tv', episode: ep(4) }, { name: 'Rat Trap' })).toMatch(/· Rat Trap$/)
})
