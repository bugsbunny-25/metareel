import { describe, expect, test, vi } from 'vitest'
import { crossFade, canCrossFade } from './view-transition.js'

vi.mock('svelte/motion', () => ({ prefersReducedMotion: { current: false } }))

function fakeDoc({ supported = true, hidden = false } = {}) {
  const listeners = new Map()
  let finish
  const doc = {
    hidden,
    documentElement: { tagName: 'HTML' },
    elementFromPoint: vi.fn(),
    addEventListener: vi.fn((t, fn) => listeners.set(t, fn)),
    removeEventListener: vi.fn((t) => listeners.delete(t)),
    listeners,
  }
  if (supported) {
    doc.startViewTransition = vi.fn((cb) => {
      const vt = { skipTransition: vi.fn(), finished: new Promise((r) => (finish = r)), updated: cb() }
      doc.finish = () => finish()
      return vt
    })
  }
  return doc
}

describe('crossFade', () => {
  test('without the API, the route just changes', () => {
    const doc = fakeDoc({ supported: false })
    const update = vi.fn()
    expect(crossFade(update, doc, false)).toBeNull()
    expect(update).toHaveBeenCalledOnce()
  })

  test('reduced motion or a hidden tab: no transition', () => {
    for (const [doc, reduced] of [[fakeDoc(), true], [fakeDoc({ hidden: true }), false]]) {
      const update = vi.fn()
      expect(crossFade(update, doc, reduced)).toBeNull()
      expect(update).toHaveBeenCalledOnce()
      expect(doc.startViewTransition).not.toHaveBeenCalled()
    }
  })

  test('runs the update inside the transition', async () => {
    const doc = fakeDoc()
    const update = vi.fn()
    const vt = crossFade(update, doc, false)
    expect(doc.startViewTransition).toHaveBeenCalledOnce()
    await vt.updated
    expect(update).toHaveBeenCalledOnce()
  })

  test('a key press during the fade skips it; listeners go when it ends', async () => {
    const doc = fakeDoc()
    const vt = crossFade(() => {}, doc, false)
    doc.listeners.get('keydown')()
    expect(vt.skipTransition).toHaveBeenCalledOnce()
    doc.finish()
    await vt.finished
    await Promise.resolve()
    expect(doc.listeners.size).toBe(0)
  })

  test('a click that starts during the fade skips it and still reaches the control under it', async () => {
    const doc = fakeDoc()
    const link = { click: vi.fn() }
    doc.elementFromPoint.mockReturnValue({ closest: () => link })
    const vt = crossFade(() => {}, doc, false)
    doc.listeners.get('pointerdown')({ clientX: 10, clientY: 20 })
    expect(vt.skipTransition).toHaveBeenCalledOnce()
    doc.finish()
    await vt.finished
    await Promise.resolve()
    // The browser sent the press to <html>, so the click's target is <html>.
    const e = { target: doc.documentElement, preventDefault: vi.fn(), stopPropagation: vi.fn() }
    doc.listeners.get('click')(e)
    expect(doc.elementFromPoint).toHaveBeenCalledWith(10, 20)
    expect(link.click).toHaveBeenCalledOnce()
    expect(e.preventDefault).toHaveBeenCalled()
  })

  test('a click on a real control is left alone', () => {
    const doc = fakeDoc()
    crossFade(() => {}, doc, false)
    doc.listeners.get('pointerdown')({ clientX: 1, clientY: 1 })
    const e = { target: { tagName: 'A' }, preventDefault: vi.fn(), stopPropagation: vi.fn() }
    doc.listeners.get('click')(e)
    expect(e.preventDefault).not.toHaveBeenCalled()
  })

  test('canCrossFade', () => {
    expect(canCrossFade(fakeDoc(), false)).toBe(true)
    expect(canCrossFade(undefined, false)).toBe(false)
  })
})
