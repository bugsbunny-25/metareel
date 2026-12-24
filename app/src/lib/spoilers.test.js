import { expect, test, vi } from 'vitest'
vi.mock('./prefs.svelte.js', () => ({ prefs: { loaded: true, values: {} } }))
import { detailsHidden, episodeName } from './spoilers.js'

const p = (values, loaded = true) => ({ loaded, values })
const ahead = { episode_number: 4, name: 'The Reveal', watch_count: 0 }
const seen = { ...ahead, watch_count: 1 }

test('details are hidden by default for what you haven’t seen, names aren’t', () => {
  expect(detailsHidden(ahead, p({}))).toBe(true)
  expect(detailsHidden(seen, p({}))).toBe(false)
  expect(episodeName(ahead, p({}))).toBe('The Reveal')
})
test('the switches', () => {
  expect(detailsHidden(ahead, p({ hide_spoilers: false }))).toBe(false)
  expect(episodeName(ahead, p({ hide_episode_names: true }))).toBe('Episode 4')
  expect(episodeName(seen, p({ hide_episode_names: true }))).toBe('The Reveal')
})
test('nothing slips out before the preferences are in', () => {
  expect(detailsHidden(ahead, p({}, false))).toBe(true)
  expect(episodeName(ahead, p({}, false))).toBe('Episode 4')
})
test('an episode without a name still reads', () => expect(episodeName({ episode_number: 2 }, p({}))).toBe('Episode 2'))
