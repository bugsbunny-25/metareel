// Adding a title to the watchlist and taking it off, as every page's bookmark does it: the
// bookmark changes at once, a line at the bottom confirms it with an Undo, and a refused change is put back
// with a Retry.
import { library } from './library.svelte.js'
import { statusLine } from './undo.js'
import { toast } from './toast.svelte.js'

/** Flip the title's place on the watchlist. again: it's a watched title you want to see again. */
export async function bookmark(kind, id, { title, poster_path = null } = {}, { again = false } = {}) {
  const listed = () => library.get(kind, id)?.status === 'watchlist'
  const was = listed()
  const before = library.get(kind, id)
  try {
    const on = await library.toggleWatchlist(kind, id, { title, poster_path })
    statusLine(on ? `Added ${title} to your watchlist${again ? ', to see again' : ''}.` : `Removed ${title} from your watchlist.`, kind, id, before, { title, poster_path })
    return on
  } catch (err) {
    // By the time Retry is pressed the title may have been changed somewhere else already.
    const run = () => { if (listed() === was) void bookmark(kind, id, { title, poster_path }, { again }) }
    toast(err.message, 'error', { actions: [{ label: 'Retry', run }] })
    return null
  }
}
