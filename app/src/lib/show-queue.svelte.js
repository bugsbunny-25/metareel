// The show queue (/me/shows) as Home and TV show it, with what you just did laid over it. A tick
// shows at once: the row keeps its episode with the tick drawn and the bar moved on, and the next
// episode rolls in when the server has answered and the queue has been read again. A refused tick
// goes back to how it was, with a Retry in the row (docs/design/follow-through.md, P1–P3 and P7).
import { SvelteMap } from 'svelte/reactivity'
import { api } from './api.js'
import { cached } from './cache.js'
import { epCode, markWatched } from './shows.js'
import { toast } from './toast.svelte.js'
import { watchedLine } from './undo.js'
import { userGeneration } from './user-state.js'
import { DONE_HOLD, TICK_HOLD, wait } from './motion.js'

const sameEpisode = (a, b) => !!a && !!b && a.season_number === b.season_number && a.episode_number === b.episode_number

/** The show with one more episode watched, for its bar while the write is on its way. */
export function bumped(s) {
  const seen = Math.min(s.aired_episodes, s.watched_episodes + 1)
  return { ...s, percent: s.aired_episodes ? Math.round((seen / s.aired_episodes) * 100) : s.percent }
}

export class ShowQueue {
  /** The queue as the server last gave it, or null. */
  queue = $state.raw(null)
  error = $state('')
  /** What shows is from before a write; the fresh one is on its way, so ticks wait. */
  stale = $state(false)
  /** show id → { show (its row, held as it was), at, state: saving | saved | finished | failed, rating } */
  marks = new SvelteMap()
  #nonce = $state(0)
  #landing = 0
  #alive = true
  #onfresh

  /** onfresh(queue) runs when a queue goes on screen. */
  constructor({ onfresh = () => {} } = {}) {
    this.#onfresh = onfresh
  }

  /** Call in an $effect and return what it returns. */
  load() {
    void this.#nonce
    this.#alive = true
    const stop = cached('me:show-queue', (signal) => api.showQueue(undefined, signal), {
      last: true,
      show: (q, { stale = false }) => {
        this.stale = stale
        void this.#land(q)
      },
      fail: (err, { cached }) => { if (!cached) this.error = err.message },
    })
    return () => {
      this.#alive = false
      stop()
    }
  }

  reload = () => { this.#nonce++ }

  /** The rows, with the ones you just acted on held until their result shows. */
  get shows() {
    return (this.queue?.shows ?? []).map((s) => {
      const m = this.marks.get(s.tmdb_id)
      return m && m.state !== 'failed' ? m.show : s
    })
  }

  /** The row's mark, or null. */
  mark = (s) => this.marks.get(s.tmdb_id) ?? null
  /** Whether the row shows its tick. */
  ticked = (s) => { const m = this.marks.get(s.tmdb_id); return !!m && m.state !== 'failed' }
  saving = (s) => this.marks.get(s.tmdb_id)?.state === 'saving'

  // Put a fresh queue on screen once the ticks it answers have been seen: 280 ms from the tap,
  // and "All caught up" for 650 ms on a show with nothing left. A newer queue replaces this one.
  async #land(q) {
    const turn = ++this.#landing
    const answered = [...this.marks].filter(([, m]) => m.state === 'saved' || m.state === 'finished')
    const due = Math.max(0, ...answered.map(([, m]) => m.at + TICK_HOLD - Date.now()))
    if (due) await wait(due)
    if (turn !== this.#landing) return
    const byId = new Map(q.shows.map((s) => [s.tmdb_id, s]))
    let done = false
    for (const [id, m] of answered) {
      if (byId.get(id)?.next_episode) continue
      done = true
      if (m.state !== 'finished') this.marks.set(id, { ...m, state: 'finished' })
    }
    if (done) await wait(DONE_HOLD)
    if (turn !== this.#landing) return
    for (const [id] of answered) if (this.marks.get(id)?.state !== 'saving') this.marks.delete(id)
    this.queue = q
    this.error = ''
    this.#onfresh(q)
  }

  #start(s, rating = null) {
    this.marks.set(s.tmdb_id, { show: bumped(s), at: Date.now(), state: 'saving', rating })
  }
  #saved(s) {
    const m = this.marks.get(s.tmdb_id)
    if (m) this.marks.set(s.tmdb_id, { ...m, state: 'saved' })
    this.reload()
  }

  /** Mark the row's next episode watched, just now. A second tap while it saves does nothing. */
  async tick(s) {
    const ep = s.next_episode
    if (!ep || this.stale || this.ticked(s)) return
    const gen = userGeneration()
    const what = `${s.title}: ${epCode(ep.season_number, ep.episode_number)}`
    this.#start(s)
    try {
      const res = await markWatched(s.tmdb_id, { season: ep.season_number, episode: ep.episode_number, precision: 'minute' })
      if (gen !== userGeneration()) return
      watchedLine(`${what} watched.`, 'tv', s.tmdb_id, res?.watch_ids, res?.previous_state)
      this.#saved(s)
    } catch (err) {
      if (gen !== userGeneration()) return
      this.marks.set(s.tmdb_id, { show: s, at: Date.now(), state: 'failed', error: err.message })
      // The row that would say so is gone with its page.
      if (!this.#alive) toast(`${what} wasn’t marked watched.`, 'error', { actions: [{ label: 'Retry', run: () => this.tick(s) }] })
    }
  }

  /** What LogWatch tells the row about a watch logged from it. */
  follow(s) {
    let mine = false
    return {
      onsent: (input) => {
        mine = sameEpisode(input, s.next_episode)
        if (mine) this.#start(s, input.rating)
      },
      onsaved: () => (mine ? this.#saved(s) : this.reload()),
      onfailed: () => { if (mine) this.marks.delete(s.tmdb_id) },
    }
  }
}
