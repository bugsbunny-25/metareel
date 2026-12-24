// Artwork for an empty page (docs/design/app-spec.html, M11): only what this tab has already loaded.
import { loadedValues } from './cache.js'
import { library } from './library.svelte.js'
import { tmdbKind } from './rows.js'

/** Every object with a poster in a response, in the order it lists them. */
function* postersIn(value) {
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (const v of value) yield* postersIn(v)
    return
  }
  const path = value.poster_path || value.poster_url
  const kind = value.tmdb_kind ?? value.kind ?? value.item?.kind
  if (path && kind) yield { path, kind: tmdbKind(kind), title: value.title ?? value.item?.name ?? value.name ?? '' }
  for (const v of Object.values(value)) yield* postersIn(v)
}

/** Up to `count` different posters: charts and Discover first, then your own titles. Asks the server for nothing. */
export function loadedPosters(kind = '', count = 3, sources = [loadedValues('pub:'), [[...library.byKey.values()]]]) {
  const out = new Map()
  for (const source of sources) {
    for (const value of source) {
      for (const p of postersIn(value)) {
        if (out.has(p.path) || (kind && p.kind !== kind)) continue
        out.set(p.path, p)
        if (out.size === count) return [...out.values()]
      }
    }
  }
  return [...out.values()]
}
