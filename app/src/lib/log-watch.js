// Sends a new watch after its dialog has closed (P6 and P7 in docs/design/follow-through.md). The
// page that opened the dialog hears how it went: onsent, then onsaved or onfailed.
import { api } from './api.js'
import { library } from './library.svelte.js'
import { toast } from './toast.svelte.js'
import { watchedLine } from './undo.js'
import { userGeneration } from './user-state.js'

/** "Severance S1 E2", or a film's name. */
export const called = (target, { season, episode }) => `${target.name}${target.kind === 'tv' ? ` S${season} E${episode}` : ''}`

/**
 * draft: the dialog's fields as they were. Refused, the entry is kept: Retry calls reopen with the
 * target, its draft and why, for the dialog to open filled in. It keeps its client key, so a watch
 * that did arrive isn't logged twice. onlogged runs when it is saved.
 */
export async function sendWatch(target, input, { draft, key, reopen, onlogged = () => {} }) {
  const gen = userGeneration()
  target.onsent?.(input)
  let entry
  try {
    entry = await api.logWatch({ ...input, client_key: key })
  } catch (err) {
    if (gen !== userGeneration()) return
    target.onfailed?.(err)
    toast(`Didn’t log ${called(target, draft)}. Your entry is kept.`, 'error', {
      sticky: true,
      actions: [{ label: 'Retry', run: () => reopen({ ...target, draft, key, why: err.message }) }, { label: 'Discard', run: () => {} }],
    })
    return
  }
  if (gen !== userGeneration()) return
  onlogged()
  await library.refresh(target.kind, target.id).catch(() => {})
  if (gen !== userGeneration()) return
  library.logged++
  watchedLine(`Logged ${called(target, draft)}.`, target.kind, target.id, entry?.id ? [entry.id] : [], entry?.previous_state)
  target.onsaved?.(entry)
}
