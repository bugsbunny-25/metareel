import { waitForSession } from './session-request.js'

// Keep the original URL and browser caching (including the sandbox on uploaded
// SVGs). Defer lazy images until they approach the viewport so a scroll during
// a session check cannot start a batch of authenticated downloads.
export function sessionImage(node, initial) {
  let observer
  let shown
  let version = 0
  const image = node.tagName === 'IMG'

  function clear() {
    version++
    observer?.disconnect()
    if (image) node.removeAttribute('src')
    else node.style.backgroundImage = ''
  }

  function update(url) {
    // An attachment updates whenever what it read changes, also to the same URL: keep that picture.
    if (url === shown) return
    shown = url
    clear()
    const current = version
    const show = () => {
      if (current !== version) return
      if (image) node.src = url
      else node.style.backgroundImage = `url("${url}")`
    }
    if (!url.startsWith('/api/v1/')) return show()
    const load = () => waitForSession().then(show).catch(() => {})
    if (node.loading === 'lazy' && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver((entries, self) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        self.disconnect()
        void load()
      }, { rootMargin: '400px' })
      observer.observe(node)
    } else {
      void load()
    }
  }
  update(initial)
  return { update, destroy: clear }
}
