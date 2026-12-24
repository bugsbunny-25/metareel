// P10 for whole pages (docs/design/follow-through.md): when one page replaces another in place, a
// picture of the old one stays, dimmed after 250 ms, until the new page has something to show. A
// picture, because the address already belongs to the new page and the old one would follow it.
import { untrack } from 'svelte'
import { SKELETON_DELAY, after } from './motion.js'

/** A page that is still loading shows a skeleton in place of (some of) its content. */
const loading = (el) => !!el.querySelector('.skeleton')
/** From here on a slow page shows what it has, skeletons included. */
const LONGEST = 3000

/**
 * Call it once in a component. key(): which page it is; body(): the element the pages are drawn in.
 * Put `ghost` (an attachment) on an empty element beside it, and hide the body while `held`.
 */
export class HeldPage {
  held = $state(false)
  dim = $state(false)
  #picture = null

  constructor(key, body) {
    let was = null
    $effect.pre(() => {
      const now = key()
      untrack(() => {
        const el = body()
        // Two quick changes: what's on screen is still the first page.
        if (was !== null && now !== was && el && !this.held) {
          this.#picture = el.cloneNode(true)
          this.#picture.removeAttribute('id')
          this.#picture.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'))
          this.held = true
        }
        was = now
      })
    })
    $effect(() => {
      key()
      if (!this.held) return
      const el = body()
      const done = (late = false) => {
        if (el && !late && loading(el)) return false
        this.held = this.dim = false
        this.#picture = null
        return true
      }
      if (done()) return
      const undim = after(SKELETON_DELAY, () => (this.dim = true))
      const seen = new MutationObserver(() => done())
      seen.observe(el, { childList: true, subtree: true })
      const enough = after(LONGEST, () => done(true))
      return () => {
        undim()
        enough()
        seen.disconnect()
      }
    })
  }

  ghost = (node) => {
    if (this.#picture) node.replaceChildren(this.#picture)
  }
}
