// What Home suggests first (docs/design/app-spec.html, Tonight on the web). The rules are the
// phone's (mobile/src/data/lead.ts), so both suggest the same thing: episodes that aired in the
// last two days, the show ticked most recently, then watchlist films on a service you pay for.
import { daysUntil, fromUTC, hm, localDay, nearDayIn } from './dates.js'
import { epCode } from './shows.js'

const JUST_AIRED_DAYS = 2
const aired = (days) => (days === 0 ? 'aired today' : days === -1 ? 'aired yesterday' : `aired ${-days} days ago`)

/** shows: the show queue. watchlist: library rows. streaming: the watchlist insights' streaming_now. */
export function leadPicks({ shows = [], watchlist = [], streaming = [], today }) {
  const out = new Map()
  const add = (p) => {
    const key = `${p.kind}:${p.id}`
    if (p.id && !out.has(key)) out.set(key, { ...p, key })
  }
  const waiting = shows.filter((s) => s.next_episode && !['on_hold', 'dropped', 'caught_up'].includes(s.stage))
  const show = (s, why, reason, spare = false) => add({ why, reason, kind: 'tv', id: String(s.tmdb_id), title: s.title ?? '', poster: s.poster_path ?? null, episode: s.next_episode, show: s, ...(spare ? { spare } : {}) })

  waiting
    .map((s) => ({ s, days: s.next_episode.air_date ? daysUntil(s.next_episode.air_date, today) : -Infinity }))
    .filter(({ days }) => days <= 0 && days >= -JUST_AIRED_DAYS)
    .sort((a, b) => b.days - a.days)
    .forEach(({ s, days }) => show(s, 'aired', `New episode · ${aired(days)}`))

  waiting
    .filter((s) => (s.stage === 'watching' || s.stage === 'new_episodes') && s.last_watched_at && !out.has(`tv:${s.tmdb_id}`))
    .sort((a, b) => fromUTC(b.last_watched_at) - fromUTC(a.last_watched_at))
    // Another show in progress is never offered (it is in Up next), but one already on the card stays.
    .forEach((s, i) => show(s, 'recent', `Carry on · last watched ${nearDayIn(localDay(fromUTC(s.last_watched_at)), today)}`, i > 0))

  const mine = new Map(streaming.filter((h) => h.on_my_services && h.tmdb_kind === 'movie').map((h) => [String(h.tmdb_id), h]))
  watchlist
    .filter((t) => t.tmdb_kind === 'movie' && t.status === 'watchlist' && mine.has(String(t.tmdb_id)) && !(t.release_date && daysUntil(t.release_date, today) > 0))
    .sort((a, b) => (a.watchlist_position ?? 1e9) - (b.watchlist_position ?? 1e9))
    .forEach((t) => add({ why: 'film', reason: 'Streaming now · on your watchlist', kind: 'movie', id: String(t.tmdb_id), title: t.title ?? '', poster: t.poster_path ?? null, runtime: t.runtime ?? null, imdb: t.imdb_rating ?? null, service: mine.get(String(t.tmdb_id)).provider_name }))
  return [...out.values()]
}

/** The pick to draw: the one on the card stays while it is still a pick. more: there is something else to step to. */
export function choosePick(picks, { at, passed }) {
  const fresh = picks.filter((p) => !p.spare && !passed.includes(p.key))
  const pick = picks.find((p) => p.key === at) ?? fresh[0] ?? null
  return { pick, more: fresh.some((p) => p.key !== pick?.key) }
}

/** The line under the title. name: the episode's name as it may be shown (lib/spoilers.js). */
export function pickFacts(p, { runtime, imdb, name } = {}) {
  if (p.kind === 'tv') return [epCode(p.episode.season_number, p.episode.episode_number), name].filter(Boolean).join(' · ')
  const minutes = runtime ?? p.runtime
  const score = imdb ?? p.imdb
  return [minutes ? hm(minutes) : '', score ? `IMDb ${score.toFixed(1)}` : '', p.service ? `on ${p.service}` : ''].filter(Boolean).join(' · ')
}
