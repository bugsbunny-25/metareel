// Undo (docs/design/app-spec.html, Undo): the line that says what happened offers it for 6 seconds. It takes
// back only what the action added: the watches the server says it stored, and the status the title
// had before.
import { api } from './api.js'
import { rereadMine } from './cache.js'
import { library, libKey } from './library.svelte.js'
import { toast } from './toast.svelte.js'
import { onUserReset, userGeneration } from './user-state.js'
import { uuid } from './uuid.js'

export const UNDO_MS = 6000

// What was done to each title, oldest first, with the status it had before ({ status,
// watchlist_position }, or null when not known). Undoing one that isn't the latest leaves the
// status to the later one, which then goes back to where this one started.
const acts = new Map()
onUserReset(() => acts.clear())

/** Note a change to a title's status or watches, so an older Undo knows it isn't the latest. */
export function acted(kind, id, before = null) {
  const key = libKey(kind, id)
  const act = { key, kind, id, before }
  acts.set(key, [...(acts.get(key) ?? []), act])
  return act
}

async function putBack(act, meta) {
  const list = acts.get(act.key) ?? []
  const i = list.indexOf(act)
  if (i >= 0 && i === list.length - 1 && act.before) {
    const { status = '', watchlist_position } = act.before
    if ((library.get(act.kind, act.id)?.status ?? '') !== status) {
      await library.setState(act.kind, act.id, status === 'watchlist' && watchlist_position ? { status, watchlist_position } : { status }, meta)
    }
  }
  if (i < 0) return
  if (list[i + 1]) list[i + 1].before = act.before
  list.splice(i, 1)
}

/** Say what happened, with Undo. undo() takes it back; refused, the line offers it again. */
export function undoable(text, undo) {
  const run = async () => {
    const gen = userGeneration()
    try {
      await undo()
      if (gen !== userGeneration()) return
      rereadMine()
      toast('Undone.')
    } catch (err) {
      if (gen !== userGeneration()) return
      rereadMine() // part of it may have gone through
      toast(`Couldn’t undo. ${err.message}`, 'error', { actions: [{ label: 'Retry', run }] })
    }
  }
  return toast(text, 'ok', { ms: UNDO_MS, actions: [{ label: 'Undo', run }] })
}

// Several episodes go in one request, so an Undo of a whole run is all or nothing per 500.
const AT_ONCE = 500
async function deleteWatches(kind, id, ids) {
  if (kind === 'tv' && ids.length > 1) {
    for (let i = 0; i < ids.length; i += AT_ONCE) await api.unmarkEpisodes(id, { watch_ids: ids.slice(i, i + AT_ONCE).join(',') })
    return
  }
  for (const w of ids) await api.deleteWatch(w).catch((err) => { if (err.status !== 404) throw err })
}

/** After a tick or a log. ids: the watches it stored; before: the server's previous_state. */
export function watchedLine(text, kind, id, ids, before) {
  const act = acted(kind, id, before ?? null)
  if (!ids?.length) return toast(text)
  return undoable(text, async () => {
    await deleteWatches(kind, id, ids)
    await library.refresh(kind, id)
    await putBack(act)
  })
}

/** After a status or watchlist change. before: the library's row as it was, or null. */
export function statusLine(text, kind, id, before, meta) {
  const act = acted(kind, id, { status: before?.status ?? '', watchlist_position: before?.watchlist_position })
  return undoable(text, () => putBack(act, meta))
}

const iso = (t) => (t && !t.includes('T') ? `${t.replace(' ', 'T')}Z` : t)

// Everything a stored watch says that a new one can be sent with.
const SENT = ['client_key', 'tmdb_kind', 'tmdb_id', 'season_number', 'episode_number', 'tz', 'utc_offset_minutes', 'time_precision',
  'rating', 'liked', 'notes', 'venue_kind', 'tags', 'venue_id', 'screen_id', 'seat', 'screening_type', 'event_name', 'with_qa',
  'price_minor', 'fees_minor', 'concessions_minor', 'currency', 'tickets_count', 'booking_source', 'subscription_id', 'face_value_minor',
  'provider_id', 'provider_name', 'monetization', 'media', 'edition', 'device', 'dimension', 'resolution', 'hdr', 'audio_format',
  'frame_rate', 'audio_language', 'subtitle_language', 'content_aspect_variable', 'screen_width', 'screen_height', 'screen_dim_unit']

/** The body that logs a deleted watch again. */
export function watchInput(w) {
  const out = {}
  for (const k of SENT) if (w[k] !== undefined && w[k] !== null) out[k] = w[k]
  out.client_key ??= uuid()
  out.ended_at = iso(w.ended_at)
  out.restore_id = w.id
  if (w.started_at) out.started_at = iso(w.started_at)
  if (w.content_aspect_ratio_text) out.content_aspect_ratio = w.content_aspect_ratio_text
  if (w.screen_aspect_ratio) out.screen_aspect_ratio = String(w.screen_aspect_ratio)
  out.formats = (w.formats ?? []).map((f) => f.slug)
  return out
}

/** After deleting one watch. w: the diary's entry; before: the library's row before the delete. */
export function deletedLine(text, w, before) {
  const act = acted(w.tmdb_kind, w.tmdb_id, before && { status: before.status ?? '', watchlist_position: before.watchlist_position })
  const input = watchInput(w)
  return undoable(text, async () => {
    await api.logWatch(input)
    await library.refresh(w.tmdb_kind, w.tmdb_id)
    await putBack(act)
  })
}
