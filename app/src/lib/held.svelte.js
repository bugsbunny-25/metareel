// P10 in docs/design/follow-through.md: when a filter, sort or page changes, what's on screen
// stays until the new result is in, dimmed once that takes longer than 250 ms, then swaps with no
// movement. A failed read drops the old result: it belongs to another filter.
//
// While the old result stays, the filters already say something else. Keep what a result was loaded
// with next to it (`map` can add it), and label the result with that, never with the filters.
import { untrack } from 'svelte'
import { cached } from './cache.js'
import { SKELETON_DELAY, after } from './motion.js'

export class Held {
  /** The result on screen: the current one, or the one before while `busy`. */
  value = $state(null)
  /** The key that result was loaded with. */
  key = $state(null)
  error = $state('')
  /** The next result is on its way. */
  busy = $state(false)
  /** It has taken long enough to dim the old one (class `dim` in app.css). */
  dim = $state(false)

  /**
   * Load key with fetch(signal). Call it in an $effect and return what it returns. Reading the key
   * on screen again refreshes it quietly, or with `once` not at all. explain(err) words an error.
   */
  load(key, fetch, map = (v) => v, { once = false, explain = (err) => err.message } = {}) {
    const other = key !== untrack(() => this.key)
    this.error = ''
    this.busy = other
    if (!other) this.dim = false
    if (once && !other) return
    const undim = after(SKELETON_DELAY, () => (this.dim = this.busy))
    const done = () => {
      undim()
      this.busy = this.dim = false
    }
    const stop = cached(key, fetch, {
      show: (v) => {
        this.value = map(v)
        this.key = key
        this.error = ''
        done()
      },
      fail: (err, { cached }) => {
        if (!cached) {
          this.value = this.key = null
          this.error = explain(err)
        }
        done()
      },
    })
    return () => {
      stop()
      undim()
    }
  }
}
