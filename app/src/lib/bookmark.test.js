import { beforeEach, expect, test, vi } from 'vitest'
import { bookmark } from './bookmark.js'
import { api } from './api.js'
import { library } from './library.svelte.js'
import { toasts } from './toast.svelte.js'
import { resetUserState } from './user-state.js'

const listed = () => library.get('movie', 7)?.status === 'watchlist'
beforeEach(() => { vi.restoreAllMocks(); resetUserState() })

test('refused: goes back, and Retry adds it', async () => {
  const add = vi.spyOn(api, 'addToWatchlist').mockRejectedValueOnce(new Error('Server down'))
  const first = bookmark('movie', 7, { title: 'Heat' })
  expect(listed()).toBe(true)
  await first
  expect(listed()).toBe(false)
  const [line] = toasts.items
  expect(line.text).toBe('Server down. It wasn’t added to your watchlist.')
  add.mockResolvedValue({ title: { title: 'Heat' }, state: { status: 'watchlist' } })
  line.actions[0].run()
  await vi.waitFor(() => expect(toasts.items.at(-1).text).toBe('Added Heat to your watchlist.'))
  expect(listed()).toBe(true)
})

test('Retry does nothing once the title was added some other way', async () => {
  const add = vi.spyOn(api, 'addToWatchlist').mockRejectedValueOnce(new Error('Server down'))
  await bookmark('movie', 7, { title: 'Heat' })
  library.byKey.set('movie:7', { tmdb_kind: 'movie', tmdb_id: 7, status: 'watchlist' })
  const off = vi.spyOn(api, 'removeFromWatchlist')
  toasts.items[0].actions[0].run()
  expect(off).not.toHaveBeenCalled()
  expect(add).toHaveBeenCalledTimes(1)
  expect(listed()).toBe(true)
})
