import { beforeEach, describe, expect, test, vi } from 'vitest'
import { enter, record, restore, savedPosition, startRecording, resetScroll } from './scroll.js'

// A window stand-in: a page whose height the test sets, and the browser's scroll clamping.
function fakeWindow() {
  const listeners = {}
  const observers = []
  const storage = new Map()
  const win = {
    innerHeight: 800,
    scrollY: 0,
    document: { documentElement: { scrollHeight: 800 }, body: {} },
    history: { scrollRestoration: 'auto' },
    sessionStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) },
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (t) => clearTimeout(t),
    requestAnimationFrame: (fn) => fn(),
    addEventListener: (t, fn) => (listeners[t] ??= new Set()).add(fn),
    removeEventListener: (t, fn) => listeners[t]?.delete(fn),
    fire: (t) => listeners[t]?.forEach((fn) => fn()),
    scrollTo({ top }) {
      win.scrollY = Math.max(0, Math.min(top, win.document.documentElement.scrollHeight - win.innerHeight))
      win.fire('scroll')
    },
    ResizeObserver: class {
      constructor(cb) { this.cb = cb; observers.push(this) }
      observe() {}
      disconnect() { observers.splice(observers.indexOf(this), 1) }
    },
    /** The page grows (content arrived): observers run, as before the next paint. */
    grow(height) {
      win.document.documentElement.scrollHeight = height
      ;[...observers].forEach((o) => o.cb())
    },
    observers,
    storage,
  }
  return win
}

let win
beforeEach(() => {
  resetScroll()
  win = fakeWindow()
})

describe('recording', () => {
  test('scrolls are saved under the entry on screen, not the one entered next', () => {
    startRecording(win)
    expect(win.history.scrollRestoration).toBe('manual')
    enter('home')
    win.document.documentElement.scrollHeight = 3000
    win.scrollTo({ top: 1678 })
    enter('title') // the hash changed: Home is left at 1,678
    win.scrollTo({ top: 0 })
    expect(savedPosition('home')).toBe(1678)
    expect(savedPosition('title')).toBe(0)
  })

  test('positions survive a reload of the tab (sessionStorage)', () => {
    const stop = startRecording(win)
    enter('home')
    record(900)
    win.fire('pagehide')
    stop()
    resetScroll()
    startRecording(win)
    expect(savedPosition('home')).toBe(900)
  })
})

describe('restore', () => {
  test('content painted from the cache: restored at once', async () => {
    enter('home')
    win.document.documentElement.scrollHeight = 3000
    expect(await restore(1678, win)).toBe(true)
    expect(win.scrollY).toBe(1678)
    expect(win.observers).toHaveLength(0)
  })

  test('content still loading: waits until the page is tall enough', async () => {
    enter('home')
    const done = restore(1678, win)
    expect(win.scrollY).toBe(0) // only 800 px of page so far
    win.grow(1200)
    expect(win.scrollY).toBe(400) // as far as it goes, still waiting
    win.grow(3000)
    expect(await done).toBe(true)
    expect(win.scrollY).toBe(1678)
    expect(savedPosition('home')).toBe(1678) // clamped steps on the way were not saved
  })

  test('you scrolling first wins: the restore stops', async () => {
    enter('home')
    const done = restore(1678, win)
    win.fire('wheel')
    expect(await done).toBe(false)
    win.grow(3000)
    expect(win.scrollY).toBe(0)
  })

  test('leaving for another page stops it, and nothing is saved under the new page', async () => {
    enter('home')
    const done = restore(1678, win)
    enter('title')
    expect(await done).toBe(false)
    expect(savedPosition('title')).toBeUndefined()
  })

  test('gives up after a few seconds', async () => {
    vi.useFakeTimers()
    try {
      enter('home')
      const done = restore(1678, win)
      vi.advanceTimersByTime(5000)
      expect(await done).toBe(false)
      expect(win.observers).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
