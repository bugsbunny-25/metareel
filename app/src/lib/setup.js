// First-run setup (docs/design/app-spec.html, First-run setup): when it opens by itself, where it
// goes on, and what it offers. The phone's copy is mobile/src/data/setup.ts.

const key = (user) => `metareel.setup.${user}`

/** Where this user left setup in this browser: { step, picked: [{ kind, id, title, poster }], again } or null. */
export function savedSetup(user) {
  try {
    return JSON.parse(localStorage.getItem(key(user)) ?? 'null')
  } catch {
    return null
  }
}
export function saveSetup(user, state) {
  try {
    if (state) localStorage.setItem(key(user), JSON.stringify(state))
    else localStorage.removeItem(key(user))
  } catch {
    // storage blocked: setup starts over next time
  }
}

/** Whether to open setup on Home: never for an account in use, unless setup itself put things in it. */
export const opensItself = ({ done, empty, saved }) => !done && (empty || (!!saved && !saved.again))

/** The steps for this run: how far you are only with a show picked, titles not after an import. */
export const stepsFor = ({ picked = [], imported = false }) => ['where', ...(imported ? [] : ['titles', ...(picked.some((p) => p.kind === 'tv') ? ['far'] : [])]), 'last']

/** The country to start with: the saved one, else the browser's region when it has charts. */
export function guessCountry(saved, region, charted, fallback) {
  if (saved) return saved
  return charted.includes(region) ? region : fallback
}

const MAX = 21
/**
 * What to pick from: today's Top 10s of the services picked (chart slugs), best places first, shows
 * and films in turn. entries: { kind, id, title, poster, rank, provider }.
 */
export function popularOn(entries, slugs) {
  const best = new Map()
  for (const e of entries) {
    if (!e.id || !e.poster || !slugs.includes(e.provider)) continue
    const k = `${e.kind}:${e.id}`
    if (!best.has(k) || e.rank < best.get(k).rank) best.set(k, e)
  }
  const of = (kind) => [...best.values()].filter((e) => e.kind === kind).sort((a, b) => a.rank - b.rank)
  const tv = of('tv'), movies = of('movie')
  const out = []
  for (let i = 0; i < Math.max(tv.length, movies.length); i++) out.push(...[tv[i], movies[i]].filter(Boolean))
  return out.slice(0, MAX)
}

/** "Netflix", "Netflix and HBO Max", "Netflix, HBO Max and 2 more". */
export function nameSome(names) {
  if (names.length <= 2) return names.join(' and ')
  return names.length === 3 ? `${names[0]}, ${names[1]} and ${names[2]}` : `${names[0]}, ${names[1]} and ${names.length - 2} more`
}

/** Aired episodes of a show, oldest first, without specials. */
export const airedOf = (seasons = [], today) => seasons.filter((s) => s.season_number > 0).flatMap((s) => (s.episodes ?? []).filter((e) => e.air_date && e.air_date <= today))
