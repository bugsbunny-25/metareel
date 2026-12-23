import { beforeEach, describe, expect, test, vi } from 'vitest'
import { called, sendWatch } from './log-watch.js'
import { api } from './api.js'
import { library } from './library.svelte.js'
import { toasts } from './toast.svelte.js'
import { resetUserState } from './user-state.js'

const film = (over = {}) => ({ kind: 'movie', id: 7, name: 'Heat', onsent: vi.fn(), onsaved: vi.fn(), onfailed: vi.fn(), ...over })
const draft = { season: 1, episode: 2, notes: 'Great' }

describe('sendWatch', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    resetUserState()
    vi.spyOn(library, 'refresh').mockResolvedValue()
  })

  test('tells the page it was sent before the server answers, then that it was saved', async () => {
    let reply
    vi.spyOn(api, 'logWatch').mockReturnValue(new Promise((r) => (reply = r)))
    const t = film(), onlogged = vi.fn(), before = library.logged
    const sent = sendWatch(t, { rating: 8 }, { draft, key: 'k1', reopen: vi.fn(), onlogged })
    expect(t.onsent).toHaveBeenCalledWith({ rating: 8 })
    expect(t.onsaved).not.toHaveBeenCalled()
    reply({ id: 1 })
    await sent
    expect(t.onsaved).toHaveBeenCalledWith({ id: 1 })
    expect(onlogged).toHaveBeenCalled()
    expect(library.logged).toBe(before + 1)
    expect(toasts.items.map((x) => x.text)).toEqual(['Logged Heat.'])
  })

  test('refused: the entry is kept, and Retry opens the dialog filled in with the same key', async () => {
    vi.spyOn(api, 'logWatch').mockRejectedValue(new Error('Server down.'))
    const t = film(), reopen = vi.fn()
    await sendWatch(t, {}, { draft, key: 'k1', reopen })
    expect(t.onfailed).toHaveBeenCalled()
    expect(t.onsaved).not.toHaveBeenCalled()
    const [line] = toasts.items
    expect(line.text).toBe('Didn’t log Heat. Your entry is kept.')
    expect(line.actions.map((a) => a.label)).toEqual(['Retry', 'Discard'])
    line.actions[0].run()
    expect(reopen).toHaveBeenCalledWith(expect.objectContaining({ id: 7, draft, key: 'k1', why: 'Server down.' }))
  })

  test('says nothing to the next user when the reply comes after a sign-out', async () => {
    let fail
    vi.spyOn(api, 'logWatch').mockReturnValue(new Promise((_, r) => (fail = r)))
    const t = film()
    const sent = sendWatch(t, {}, { draft, key: 'k1', reopen: vi.fn() })
    resetUserState()
    fail(new Error('late'))
    await sent
    expect(t.onfailed).not.toHaveBeenCalled()
    expect(toasts.items).toEqual([])
  })

  test('names an episode by its season and number', () => {
    expect(called({ kind: 'tv', name: 'Severance' }, draft)).toBe('Severance S1 E2')
  })
})
