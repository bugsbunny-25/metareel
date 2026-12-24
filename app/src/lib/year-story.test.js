import { describe, expect, it } from 'vitest'
import { bigTime, storyPages, yearPicture } from './year-story.js'

const year = {
  year: 2025,
  totals: { watches: 60, movie_watches: 20, episode_watches: 40, minutes: 13140, hours: 219 },
  most_watched: [{ tmdb_kind: 'tv', tmdb_id: '1', title: 'Dexter', watches: 17, minutes: 840, genres: ['Drama'] }, { tmdb_kind: 'tv', tmdb_id: '2', title: 'B', watches: 9, genres: ['Drama'] }, { tmdb_kind: 'movie', tmdb_id: '3', title: 'C', watches: 2, genres: [] }],
  genres: [{ genre: 'Drama', titles: 12 }, { genre: 'Comedy', titles: 5 }],
  by_venue: [{ label: 'theater', watches: 4 }],
  streaks: { longest: 12 },
}
const posterOf = (t) => `/${t.tmdb_id}.jpg`

describe('storyPages', () => {
  it('has a page per thing worth saying, in order', () => {
    const pages = storyPages({
      year, posterOf, before: { totals: { minutes: 6000 } },
      rated: [{ tmdb_id: '3', title: 'C', rating: 10, poster_path: '/3.jpg' }, { tmdb_id: '4', title: 'D', rating: 6 }, { tmdb_id: '4', title: 'D', rating: 10 }],
      days: [{ day: '2025-03-02', watches: 5, minutes: 300 }, { day: '2025-04-02', watches: 1, minutes: 60 }],
    })
    expect(pages.map((p) => p.id)).toEqual(['hours', 'show', 'film', 'genre', 'day', 'cinema', 'before'])
    expect(pages[0]).toMatchObject({ kicker: 'Your 2025', big: ['9 days', '3 hours'], posters: ['/1.jpg', '/3.jpg', '/2.jpg'] })
    expect(pages[2].sub).toBe('Out of 2 films you rated, the only one')
    expect(pages[6].big).toEqual(['119 hours more'])
  })
  it('leaves out what has nothing to say, and is no story at all under ten watches', () => {
    expect(storyPages({ year: { ...year, genres: [], by_venue: [], most_watched: [] } }).map((p) => p.id)).toEqual(['hours'])
    expect(storyPages({ year: { ...year, totals: { ...year.totals, watches: 9 } } })).toEqual([])
    expect(storyPages({ year, soFar: true })[0].kicker).toBe('Your 2025 so far')
  })
})
it('puts a time on at most two lines', () => {
  expect(bigTime(45)).toEqual(['45 minutes'])
  expect(bigTime(47 * 60)).toEqual(['47 hours'])
  expect(bigTime(35 * 24 * 60)).toEqual(['35 days'])
})
it('says the same on the picture as the phone', () => {
  expect(yearPicture(year, posterOf)).toEqual({ hours: '219', hoursLabel: 'hours watched', numbers: [{ value: '20', label: 'films' }, { value: '40', label: 'episodes' }, { value: '12', label: 'day streak' }], most: 'Dexter', posters: ['/1.jpg', '/3.jpg', '/2.jpg'] })
  expect(yearPicture({ totals: { watches: 0 } }, posterOf)).toBeNull()
})
