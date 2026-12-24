// Where you stand with a title, in one place so every page says the same words. The phone's
// copy is mobile/src/data/title-state.ts; change both together (docs/design/app-spec.html, Watched state).
import { stars } from './rows.js'

const times = (n) => (n === 2 ? ' twice' : n > 2 ? ` ${n} times` : '')

/** "12 Nov", with the year when it isn't this one. The server's times are UTC without a zone. */
export function watchedDay(at, now = new Date()) {
  if (!at) return ''
  const d = new Date(/Z|[+-]\d\d:?\d\d$/.test(at) ? at : `${at.replace(' ', 'T')}Z`)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })
}

/**
 * t: the library's row (or null). progress: { watched_episodes, aired_episodes } from the show
 * queue or the show page, when it's at hand.
 * watched: a film you've seen, or a show with nothing aired left. started: watched, or a show
 * part-way. text: "Watched · ★★★★ · 12 Nov", "Watching · 17 of 18", "On your watchlist" or ''.
 * short: the same without rating, date or counts.
 */
export function titleState(kind, t, progress = null) {
  const onWatchlist = t?.status === 'watchlist'
  const count = t?.watch_count ?? 0
  let watched, started
  let text = '', short = ''

  if (kind === 'movie') {
    watched = count > 0 || t?.status === 'completed'
    started = watched || t?.status === 'watching'
    if (watched) {
      short = `Watched${times(count)}`
      text = onWatchlist ? short : [short, stars(t.rating), watchedDay(t.last_watched_at)].filter(Boolean).join(' · ')
    } else if (started) text = short = 'Watching'
  } else {
    const seen = progress?.watched_episodes ?? t?.episodes_watched ?? 0
    const aired = progress?.aired_episodes ?? 0
    // The counts decide when they're known, so a new episode makes a finished show "Watching" again.
    watched = aired > 0 && seen > 0 ? seen >= aired : t?.status === 'completed'
    started = watched || seen > 0 || count > 0 || t?.status === 'watching'
    if (started) {
      short = watched ? 'Watched' : t?.status === 'on_hold' ? 'On hold' : t?.status === 'dropped' ? 'Dropped' : 'Watching'
      const n = watched ? (aired > 1 ? `all ${aired}` : '') : seen && aired ? `${seen} of ${aired}` : seen ? `${seen} ${seen === 1 ? 'episode' : 'episodes'}` : ''
      text = [short, n].filter(Boolean).join(' · ')
    }
  }

  if (onWatchlist) {
    text = text ? `${text} · to see again` : 'On your watchlist'
    short = short ? `${short} · to see again` : 'On your watchlist'
  }
  return { watched, started, onWatchlist, text, short }
}

/** The watchlist button belongs on titles you haven't started, and on any already on the list (to take it off). */
export const offersWatchlist = (s) => s.onWatchlist || !s.started

/** offersWatchlist for a library row. */
export const canList = (kind, t) => offersWatchlist(titleState(kind, t))

/** The show queue as { tmdb_id: progress }, for titleState. */
export const progressById = (queue) => new Map((queue?.shows ?? []).map((s) => [String(s.tmdb_id), s]))
