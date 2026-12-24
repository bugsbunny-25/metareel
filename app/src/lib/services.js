// Streaming offers come per plan and channel ("HBO Max Amazon Channel", "Netflix Standard with
// Ads"). Everywhere a service appears once, under the name you'd actually pay (docs/design/app-spec.html,
// One name, one date, one logo): by the provider ids the rotation endpoint lists per service
// when they're at hand, else by tidying the name. The phone's copy is mobile/src/data/services.ts.

const SUFFIX = /\s+(Amazon Channel|Apple TV Channel|Roku Premium Channel|Standard with Ads|Basic with Ads|with Ads|with Showtime|Premium Plus|Premium|Essential|Standard|Basic)$/i
const RENAME = { 'Amazon Prime Video': 'Prime Video', 'Amazon Prime': 'Prime Video', 'Disney Plus': 'Disney+', 'Paramount Plus': 'Paramount+', 'Apple TV Plus': 'Apple TV+', 'MGM Plus': 'MGM+', 'AMC Plus': 'AMC+', 'Discovery Plus': 'Discovery+', fuboTV: 'Fubo' }

/** families: Map(provider id → service name), from rotation services' provider_ids. */
export function familyMap(services = []) {
  const m = new Map()
  for (const s of services) for (const id of s.provider_ids ?? [s.provider_id]) m.set(id, s.provider_name)
  return m
}

/** The service an offer belongs to. */
export function serviceOf(offer, families) {
  const known = families?.get(offer.provider_id)
  let n = (known ?? offer.provider_name ?? '').trim()
  if (!known) for (let i = 0; i < 3 && SUFFIX.test(n); i++) n = n.replace(SUFFIX, '').trim()
  return RENAME[n] ?? n
}

/** Distinct services for a list of offers, in order. */
export const servicesOf = (offers = [], families) => [...new Set(offers.map((o) => serviceOf(o, families)))]

/**
 * Offers merged into services: [{ name, logo, link, mine, ways: [{ name, link, mine }] }], the ones
 * you pay for first. paid: provider ids you pay for (an offer's own on_my_services counts too).
 * The logo is the plain service's when there is one; the link is of the way you pay for, else its.
 */
export function mergeServices(offers = [], { families, paid = [] } = {}) {
  const ids = new Set((paid ?? []).map(Number))
  const by = new Map()
  for (const o of offers) {
    const name = serviceOf(o, families)
    const s = by.get(name) ?? by.set(name, { name, logo: null, link: null, mine: false, ways: [] }).get(name)
    const way = { name: (o.provider_name ?? '').trim(), logo: o.logo_path ?? null, link: o.url || o.link || null, mine: !!o.on_my_services || ids.has(Number(o.provider_id)) }
    const same = s.ways.find((w) => w.name === way.name)
    if (!same) s.ways.push(way)
    else {
      if (way.mine && !same.mine) same.link = way.link ?? same.link
      same.mine ||= way.mine
    }
  }
  for (const s of by.values()) {
    // The way you pay for, then the plain service (the shortest name).
    s.ways.sort((a, b) => b.mine - a.mine || a.name.length - b.name.length)
    const plain = [...s.ways].sort((a, b) => a.name.length - b.name.length).find((w) => w.logo) ?? s.ways[0]
    s.logo = plain.logo
    s.mine = s.ways.some((w) => w.mine)
    s.link = (s.ways.find((w) => w.mine) ?? plain).link
  }
  return [...by.values()].sort((a, b) => b.mine - a.mine)
}

/** "1.2M", "612k", "5,400". */
export function votes(n) {
  if (n == null) return ''
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`
  if (n >= 1e4) return `${Math.round(n / 1e3)}k`
  return n.toLocaleString()
}

const region = new Intl.DisplayNames(undefined, { type: 'region' })
/** "United Kingdom" for GB. */
export const regionName = (cc) => { try { return region.of(cc) ?? cc } catch { return cc } }
