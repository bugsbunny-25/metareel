// What the pages of Your year say (#/year/{year}), from /me/stats/year and its neighbours. One idea
// per page; one without enough to say is left out. The picture on the last page is the phone's
// (mobile/src/data/year-picture.ts): never a price, a cinema or a place.
import { dayLabel } from './dates.js'
import { plural, splitDuration } from './duration.js'

/** With fewer watches than this in the year there is no story, only the numbers. */
export const ENOUGH = 10
const count = (n) => Math.round(n ?? 0).toLocaleString()

/** ["9 days", "3 hours"]: a big number on at most two lines. */
export function bigTime(minutes) {
  const h = Math.round((minutes ?? 0) / 60)
  if ((minutes ?? 0) < 60) return [plural(minutes ?? 0, 'minute')]
  if (h < 48) return [plural(h, 'hour')]
  const { months, days, hours } = splitDuration(minutes)
  const d = months * 30 + days
  return hours ? [plural(d, 'day'), plural(hours, 'hour')] : [plural(d, 'day')]
}

/** Shows and films in turn, starting with the most watched: a show's episodes would crowd every film out. */
export function inTurn(top = []) {
  const same = top.filter((x) => x.tmdb_kind === top[0]?.tmdb_kind)
  const other = top.filter((x) => x.tmdb_kind !== top[0]?.tmdb_kind)
  return same.flatMap((x, i) => (other[i] ? [x, other[i]] : [x])).concat(other.slice(same.length))
}
const postersFor = (list, posterOf, n) => [...new Set(list.map(posterOf).filter(Boolean))].slice(0, n)
const STARS = { 10: 'Five stars from you', 9: 'Four and a half stars from you', 8: 'Four stars from you' }

/**
 * year: /me/stats/year. before: the year before's, or null. rated: the year's rated film
 * watches, newest first.
 * days: /me/stats/calendar's days. soFar: the year isn't over. → [{ id, kicker, big: [lines], sub, posters }]
 */
export function storyPages({ year: y, before = null, rated: watches = [], days = [], posterOf = () => null, soFar = false }) {
  const t = y?.totals
  if (!t || (t.watches ?? 0) < ENOUGH) return []
  const pages = []
  const top = y.most_watched ?? []
  const films = t.movie_watches ?? 0, episodes = t.episode_watches ?? 0
  const what = films && episodes ? 'of films and episodes' : films ? 'of films' : 'of episodes'
  if (t.minutes) {
    pages.push({ id: 'hours', kicker: `Your ${y.year}${soFar ? ' so far' : ''}`, big: bigTime(t.minutes), sub: `${what}.${t.minutes >= 48 * 60 ? ` That’s ${count(t.minutes / 60)} hours.` : ''}`, posters: postersFor(inTurn(top), posterOf, 3) })
  }

  const show = top.find((x) => x.tmdb_kind === 'tv')
  if (show?.watches >= 3) {
    pages.push({ id: 'show', kicker: soFar ? 'The one you can’t leave' : 'The one you couldn’t leave', big: [show.title], sub: `${plural(show.watches, 'episode')}${show.minutes >= 60 ? `, ${plural(Math.round(show.minutes / 60), 'hour')} together` : ''}`, posters: postersFor([show], posterOf, 1), href: `#/show/${show.tmdb_id}` })
  }

  // A film's rating is its latest one.
  const rated = [...new Map(watches.filter((w) => w.rating).toReversed().map((w) => [w.tmdb_id, w])).values()].reverse()
  const best = Math.max(0, ...rated.map((x) => x.rating))
  if (rated.length >= 2 && STARS[best]) {
    const at = rated.filter((x) => x.rating === best)
    const film = at.find((x) => x.poster_path) ?? at[0]
    pages.push({ id: 'film', kicker: STARS[best], big: [film.title], sub: at.length === 1 ? `Out of ${rated.length} films you rated, the only one` : `One of ${at.length}, out of ${rated.length} films you rated`, posters: [film.poster_path].filter(Boolean), href: `#/title/movie/${film.tmdb_id}` })
  }

  const [genre, second] = y.genres ?? []
  if (genre?.titles >= 3) {
    pages.push({ id: 'genre', kicker: 'What you kept coming back to', big: [genre.genre], sub: `${plural(genre.titles, 'title')}${second ? `. Next came ${second.genre}, with ${second.titles}` : ''}`, posters: postersFor(top.filter((x) => x.genres?.includes(genre.genre)), posterOf, 3) })
  }

  const busiest = [...days].sort((a, b) => (b.minutes ?? 0) - (a.minutes ?? 0) || b.watches - a.watches)[0]
  if (busiest?.watches >= 3) {
    pages.push({ id: 'day', kicker: 'Your busiest day', big: [dayLabel(busiest.day, `${y.year}-12-31`)], sub: `${plural(busiest.watches, 'watch', 'watches')}${busiest.minutes >= 60 ? ` in ${plural(Math.round(busiest.minutes / 60), 'hour')}` : ''}`, posters: [] })
  }

  const cinema = (y.by_venue ?? []).find((v) => v.label === 'theater')?.watches ?? 0
  if (cinema >= 2) {
    pages.push({ id: 'cinema', kicker: 'On the big screen', big: [plural(cinema, 'time')], sub: soFar ? 'you’ve been to the cinema' : 'you went to the cinema', posters: [] })
  }

  const was = before?.totals?.minutes ?? 0
  if (was >= 600 && t.minutes) {
    const diff = t.minutes - was
    const h = Math.round(Math.abs(diff) / 60)
    if (h) pages.push({ id: 'before', kicker: `Beside ${y.year - 1}`, big: [`${plural(h, 'hour')} ${diff > 0 ? 'more' : 'fewer'}`], sub: `${count(t.minutes / 60)} hours${soFar ? ' so far' : ''}, against ${count(was / 60)} the year before`, posters: [] })
  }
  return pages
}

/** What the picture to share says; null for a year with nothing logged. */
export function yearPicture(y, posterOf) {
  const t = y?.totals
  if (!t?.watches) return null
  const hours = Math.round(t.hours ?? 0)
  const top = y.most_watched ?? []
  const numbers = [[t.movie_watches, 'film', 'films'], [t.episode_watches, 'episode', 'episodes'], [y.streaks?.longest, 'day streak', 'day streak']]
  return {
    hours: count(hours),
    hoursLabel: hours === 1 ? 'hour watched' : 'hours watched',
    numbers: numbers.filter(([n]) => n > 0).map(([n, one, many]) => ({ value: count(n), label: n === 1 ? one : many })),
    most: top[0]?.title ?? null,
    posters: postersFor(inTurn(top), posterOf, 4),
  }
}
