// Episode writes on the show page. A single tick is optimistic: the episode shows as watched
// at once (with a pending cue) while the write is out, and the show's other controls stay
// usable, so you can tick the next one straight away. Bulk marks and deletes wait for the
// reply, with the busy state on the control that started them only.
//
// Writes to the show are sent one after another so replies always arrive in commit order
// (parallel ticks could otherwise let a newer reply without E1 win over E1's slower reply).
// The page's data stays the server's: ticks on their way are laid over it (withTicks).
import { SvelteSet } from 'svelte/reactivity'

export const epKey = (season, episode) => `${season}:${episode}`

/**
 * The show payload with the ticks on their way shown as watched. Counts move with them
 * (season, and overall progress for regular seasons), so the header agrees with the list.
 */
export function withTicks(data, ticking, now = new Date().toISOString()) {
  if (!data || !ticking.size) return data
  let added = 0
  const seasons = data.seasons.map((s) => {
    let n = 0
    const episodes = s.episodes.map((e) => {
      if (e.watch_count || !ticking.has(epKey(e.season_number, e.episode_number))) return e
      n++
      return { ...e, watch_count: 1, last_watched_at: now }
    })
    if (!n) return s
    if (s.season_number > 0) added += n
    return { ...s, episodes, watched_episodes: s.watched_episodes + n }
  })
  const p = data.progress
  const progress = p && added
    ? { ...p, watched_episodes: p.watched_episodes + added, percent: p.aired_episodes ? Math.min(100, Math.round(((p.watched_episodes + added) / p.aired_episodes) * 100)) : p.percent }
    : p
  return { ...data, seasons, progress }
}

export class EpisodeWrites {
  /** Episodes ticked and not yet confirmed. */
  ticking = new SvelteSet()
  /** Controls waiting for a reply: 'all', 'season:2', 'upto:1:3', 'unmark:1:3', … */
  busy = new SvelteSet()
  #queue = Promise.resolve()

  /** show(reply) puts a show payload on screen; reload() re-reads it when a reply has none. */
  constructor(show, reload) {
    this.show = show
    this.reload = reload
  }

  #settle(res) {
    if (res?.title) this.show(res)
    else this.reload()
  }

  #enqueue(send) {
    const run = this.#queue.catch(() => {}).then(send)
    this.#queue = run
    return run
  }

  /**
   * Mark one episode watched, showing it at once. A tick already on its way is not sent
   * twice. Rejects (and the episode goes back to unwatched) when the write fails.
   */
  async tick(season, episode, send) {
    const key = epKey(season, episode)
    if (this.ticking.has(key)) return null
    this.ticking.add(key)
    try {
      const res = await this.#enqueue(send)
      this.#settle(res)
      return res
    } finally {
      this.ticking.delete(key)
    }
  }

  /** A write that waits for its reply, marking only its own control busy. */
  async run(control, send) {
    if (this.busy.has(control)) return null
    this.busy.add(control)
    try {
      const res = await this.#enqueue(send)
      this.#settle(res)
      return res
    } finally {
      this.busy.delete(control)
    }
  }
}
