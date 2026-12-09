// The country and service every chart screen reads, remembered per browser.
import { api } from './api.js'
import { onUserReset } from './user-state.js'

const KEY = 'metareel.scope'

function saved() {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null') ?? {}
  } catch {
    return {}
  }
}

const initial = saved()
const FALLBACK = { country: 'US', provider: 'netflix' }
let own = !!initial.country
/** Whether this browser has a country of its own; if not, the user's saved default applies. */
export const hasOwnScope = () => own
export const scope = $state({ country: initial.country ?? FALLBACK.country, provider: initial.provider ?? FALLBACK.provider })

// A scope that came from the signed-out user's preferences goes back to the default.
onUserReset(() => {
  if (!own) Object.assign(scope, FALLBACK)
})

/** Reference data for the pickers: countries that have charts (`countries`), every country
 *  (`allCountries`, for names), and each service's charted countries. */
export const reference = $state({ loaded: false, countries: [], allCountries: [], providers: [] })

/** own: false applies a scope (the user's saved default) without making it this browser's choice. */
export function setScope(patch, { own: mine = true } = {}) {
  Object.assign(scope, patch)
  // Keep the pair valid: a service must chart in the chosen country.
  const p = reference.providers.find((x) => x.slug === scope.provider)
  if (p && !p.countries.includes(scope.country)) {
    scope.provider = reference.providers.find((x) => x.countries.includes(scope.country))?.slug ?? scope.provider
  }
  if (!mine) return
  own = true
  try {
    localStorage.setItem(KEY, JSON.stringify({ country: scope.country, provider: scope.provider }))
  } catch {
    // storage blocked: the choice lasts for this visit only
  }
}

export async function loadReference() {
  if (reference.loaded) return
  const [countries, providers] = await Promise.all([api.countries(), api.providers()])
  const charted = new Set(providers.flatMap((p) => p.countries))
  reference.allCountries = countries
  reference.countries = countries.filter((c) => charted.has(c.code))
  reference.providers = providers
  reference.loaded = true
}

const PROVIDER_NAMES = {
  netflix: 'Netflix', 'amazon-prime': 'Prime Video', 'apple-tv': 'Apple TV+', disney: 'Disney+', 'hbo-max': 'HBO Max',
  hulu: 'Hulu', 'paramount-plus': 'Paramount+', peacock: 'Peacock', itunes: 'Buy or Rent',
}
export const providerName = (slug) => PROVIDER_NAMES[slug] ?? slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
export const countryName = (code) => reference.allCountries.find((c) => c.code === code)?.name ?? code
/** "in the United States", "in India". */
export const inCountry = (code) => (['US', 'GB', 'NL', 'AE', 'PH'].includes(code) ? 'the ' : '') + countryName(code)
