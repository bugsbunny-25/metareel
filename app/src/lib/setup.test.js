import { describe, expect, it } from 'vitest'
import { airedOf, guessCountry, nameSome, opensItself, popularOn, stepsFor } from './setup.js'

describe('setup', () => {
  it('opens itself only for an account with nothing in it, or one it was filling', () => {
    expect(opensItself({ done: false, empty: true, saved: null })).toBe(true)
    expect(opensItself({ done: false, empty: false, saved: null })).toBe(false)
    expect(opensItself({ done: false, empty: false, saved: { step: 'far' } })).toBe(true)
    expect(opensItself({ done: false, empty: false, saved: { step: 'far', again: true } })).toBe(false)
    expect(opensItself({ done: true, empty: true, saved: null })).toBe(false)
  })
  it('asks how far you are only about shows, and what you watch only without an import', () => {
    expect(stepsFor({ picked: [{ kind: 'movie' }] })).toEqual(['where', 'titles', 'last'])
    expect(stepsFor({ picked: [{ kind: 'tv' }] })).toEqual(['where', 'titles', 'far', 'last'])
    expect(stepsFor({ imported: true })).toEqual(['where', 'last'])
  })
  it('guesses the country from the region only where there are charts', () => {
    expect(guessCountry('IN', 'GB', ['GB'], 'US')).toBe('IN')
    expect(guessCountry(undefined, 'GB', ['GB'], 'US')).toBe('GB')
    expect(guessCountry(undefined, 'LI', ['GB'], 'US')).toBe('US')
  })
  it('offers what charts on the services picked, shows and films in turn', () => {
    const e = (kind, id, rank, provider = 'netflix') => ({ kind, id, rank, provider, poster: '/p.jpg' })
    expect(popularOn([e('movie', 1, 1), e('movie', 2, 2), e('tv', 3, 4), e('tv', 3, 2, 'hulu'), e('tv', 4, 1, 'disney')], ['netflix', 'hulu']).map((x) => x.id)).toEqual([3, 1, 2])
  })
  it('names a few services', () => {
    expect(nameSome(['A', 'B'])).toBe('A and B')
    expect(nameSome(['A', 'B', 'C', 'D'])).toBe('A, B and 2 more')
  })
  it('lists aired episodes without specials', () => {
    expect(airedOf([{ season_number: 0, episodes: [{ air_date: '2020-01-01' }] }, { season_number: 1, episodes: [{ air_date: '2020-01-01', n: 1 }, { air_date: '2030-01-01' }, { air_date: null }] }], '2026-01-01')).toEqual([{ air_date: '2020-01-01', n: 1 }])
  })
})
