// API client for the user app. Same origin, so the HttpOnly session cookie set by
// /api/v1/auth/login authenticates every call: the public data routes accept a user
// session, and /api/v1/me/* requires one. The app never sends an API key.

import { sessionFetch, SessionEndedError, waitForSession } from './session-request.js'
import { noteWrite } from './cache.js'

const BASE = '/api/v1'

export class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

// raw sends a Blob / File as the body as it is, with Content-Type type.
// A /me write (anything but GET) empties the read cache's /me entries before it is sent and
// again once it has an answer or fails, so no page paints what it showed before the write.
async function request(method, path, { body, raw, type, signal } = {}) {
  if (method === 'GET' || !path.startsWith('/me')) return send(method, path, { body, raw, type, signal })
  noteWrite()
  try {
    return await send(method, path, { body, raw, type, signal })
  } finally {
    noteWrite()
  }
}

async function send(method, path, { body, raw, type, signal } = {}) {
  const headers = { Accept: 'application/json' }
  if (raw !== undefined) headers['Content-Type'] = type ?? 'application/octet-stream'
  else if (body !== undefined) headers['Content-Type'] = 'application/json'
  const sendRequest = path.startsWith('/auth/') ? fetch : sessionFetch
  const res = await sendRequest(BASE + path, {
    method,
    signal,
    credentials: 'same-origin',
    headers,
    body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) throw await apiError(res)
  if (res.status === 204) return null
  return res.json()
}

/** The ApiError for a failed response: its JSON error, or a retry hint on a 429. */
async function apiError(res) {
  let message = res.statusText || `HTTP ${res.status}`
  try {
    message = (await res.json()).error ?? message
  } catch {
    // non-JSON error body; keep the status text
  }
  if (res.status === 429) {
    const after = res.headers.get('Retry-After')
    message = after ? `Too many requests. Try again in ${after} seconds.` : 'Too many requests. Try again in a minute.'
  }
  return new ApiError(res.status, message)
}

/**
 * Downloads a file the server sends as an attachment (the personal export) and saves it under
 * the name in its Content-Disposition. Errors throw like request's.
 */
async function download(path) {
  const res = await sessionFetch(BASE + path, { credentials: 'same-origin' })
  if (!res.ok) throw await apiError(res)
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'metareel-export'
  const url = URL.createObjectURL(await res.blob())
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return name
}

function qs(params) {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v))
  const s = p.toString()
  return s ? `?${s}` : ''
}

/** Chart category in a URL: movies | tv-shows. */
const seg = (category) => (category === 'tv_shows' || category === 'tv-shows' ? 'tv-shows' : 'movies')

export const api = {
  // Sign-in
  login: (username, password) => request('POST', '/auth/login', { body: { username, password } }),
  logout: async () => {
    // Let any pending Set-Cookie finish before deleting the session.
    try {
      await waitForSession()
    } catch (err) {
      if (err instanceof SessionEndedError) return
    }
    return request('POST', '/auth/logout')
  },

  /** Everything you entered: format json | csv | letterboxd. Resolves to the saved file's name. */
  exportMine: (format) => download(`/me/export${qs({ format })}`),

  // Reference lists
  countries: (signal) => request('GET', '/countries', { signal }),
  providers: (signal) => request('GET', '/providers', { signal }),

  // Charts and movement
  /** date: YYYY-MM-DD for a past chart; omitted for the latest. */
  /** Every service's latest movie and TV charts in a country (for the Top 10 badge). */
  top10Country: (country, signal) => request('GET', `/top10/${country}`, { signal }),
  // Live lists from TMDB, cached by the server for half an hour.
  trending: (kind, signal) => request('GET', `/titles/trending${qs({ kind })}`, { signal }),
  inCinemas: (country, signal) => request('GET', `/titles/in-cinemas/${country}`, { signal }),
  top10: (category, country, provider, signal, date) => request('GET', `/top10/${seg(category)}/${country}/${provider}${qs({ date })}`, { signal }),
  /** Dates a scope has charts for, newest first: { items: [{ date, category, entries }] }. */
  chartDates: (country, provider, signal) => request('GET', `/charts/${country}/${provider}/dates${qs({ limit: 366 })}`, { signal }),
  top10History: (category, country, provider, from, to, signal) =>
    request('GET', `/top10/${seg(category)}/${country}/${provider}/history${qs({ from, to })}`, { signal }),
  movers: (country, provider, date, signal) => request('GET', `/movers${qs({ country, provider, date })}`, { signal }),
  breakouts: (date, signal) => request('GET', `/breakouts${qs({ date })}`, { signal }),
  availabilityChanges: (country, signal) => request('GET', `/availability/changes${qs({ country, limit: 200 })}`, { signal }),

  // Discover, per country: highly rated titles not charting here, titles charting abroad you
  // can't stream here, and which subscriptions earn their keep (subscribed = TMDB provider ids).
  hiddenGems: (country, params, signal) => request('GET', `/discover/${country}/hidden-gems${qs(params)}`, { signal }),
  elsewhere: (country, params, signal) => request('GET', `/discover/${country}/elsewhere${qs(params)}`, { signal }),
  rotation: (country, params, signal) => request('GET', `/discover/${country}/rotation${qs(params)}`, { signal }),
  // What a service added (per day, live from JustWatch; at most 31 days) and has announced.
  newOnService: (country, service, params, signal) => request('GET', `/titles/new/${country}/${service}${qs(params)}`, { signal }),
  upcomingOnService: (country, service, params, signal) => request('GET', `/titles/upcoming/${country}/${service}${qs(params)}`, { signal }),
  // Episodes airing (from/to, at most 62 days) of shows streamable in the country.
  calendar: (country, params, signal) => request('GET', `/calendar/${country}${qs(params)}`, { signal }),
  // Titles ranked by Top 10 points: period day|week|month, country / provider omitted = all.
  leaderboard: (params, signal) => request('GET', `/leaderboards${qs(params)}`, { signal }),
  // Netflix's own weekly Top 10 (global or a country; week = any date in it) and all-time lists.
  netflixWeek: (country, week, signal) => request('GET', `/netflix/top10${country ? `/${country}` : ''}${qs({ week })}`, { signal }),
  netflixMostPopular: (signal) => request('GET', '/netflix/most-popular', { signal }),
  // Chart analytics: genres, decay, release-lag, origins (country, provider, from, to).
  analytics: (name, params, signal) => request('GET', `/analytics/${name}${qs(params)}`, { signal }),

  // Search: charted titles only (with last_charted), all of TMDB (needs a TMDB key), and ID lookup.
  searchCharted: (q, kind, signal) => request('GET', `/search${qs({ q, kind, limit: 8 })}`, { signal }),
  searchTMDB: (q, kind, signal) => request('GET', `/me/titles/search${qs({ q, kind, limit: 10 })}`, { signal }),
  lookup: (params, signal) => request('GET', `/titles/lookup${qs(params)}`, { signal }),

  // Titles
  ratingsBatch: (ids, signal) => request('GET', `/titles/tmdb/ratings${qs({ ids: ids.join(',') })}`, { signal }),
  overview: (kind, id, signal) => request('GET', `/titles/tmdb/${kind}/${id}`, { signal }),
  timeline: (kind, id, country, signal) => request('GET', `/titles/tmdb/${kind}/${id}/timeline${qs({ country })}`, { signal }),
  /** Every day the title was in a Top 10 (country, service, rank) and a summary per chart. */
  rankings: (kind, id, signal, from) => request('GET', `/titles/tmdb/${kind}/${id}/rankings${qs({ from })}`, { signal }),
  history: (kind, id, signal) => request('GET', `/titles/tmdb/${kind}/${id}/history`, { signal }),
  availabilityHistory: (kind, id, signal) => request('GET', `/titles/tmdb/${kind}/${id}/availability/history`, { signal }),
  credits: (kind, id, signal) => request('GET', `/titles/tmdb/${kind}/${id}/credits`, { signal }),

  // People: profile and filmography from TMDB, plus the chart record of their titles.
  person: (id, signal) => request('GET', `/people/${id}`, { signal }),
  searchPeople: (q, signal) => request('GET', `/me/people/search${qs({ q, limit: 5 })}`, { signal }),

  // Your account: who you are, where you're signed in, your password and preferences.
  account: (signal) => request('GET', '/me/account', { signal }),
  changePassword: (current, next) => request('POST', '/me/password', { body: { current_password: current, new_password: next } }),
  endSession: (id) => request('DELETE', `/me/sessions/${id}`),
  endOtherSessions: () => request('DELETE', '/me/sessions'),
  preferences: (signal) => request('GET', '/me/preferences', { signal }),
  // PATCH merges the keys sent (null clears one), so two devices changing different
  // preferences don't overwrite each other, as a whole-object PUT would.
  patchPreferences: (patch) => request('PATCH', '/me/preferences', { body: patch }),

  // The signed-in user's library
  myTitles: (offset = 0, signal) => request('GET', `/me/titles${qs({ limit: 200, offset })}`, { signal }),
  myTitle: (kind, id, signal) => request('GET', `/me/titles/${kind}/${id}`, { signal }),
  // Status, favourite or watchlist note (a rating comes from the latest rated watch, not from here).
  setTitle: (kind, id, patch) => request('PUT', `/me/titles/${kind}/${id}`, { body: patch }),
  // Clears status, favourite and note; watches are kept.
  clearTitle: (kind, id) => request('DELETE', `/me/titles/${kind}/${id}`),
  addToWatchlist: (kind, id) => request('PUT', `/me/watchlist/${kind}/${id}`, { body: {} }),
  removeFromWatchlist: (kind, id) => request('DELETE', `/me/watchlist/${kind}/${id}`),
  // services: 'mine' (only your services) or 'all' (every subscription service, each hit
  // flagged on_my_services, for a page that shows both).
  watchlistInsights: (country, { days, services = 'mine', signal } = {}) =>
    request('GET', `/me/watchlist/insights${qs({ country, days, services })}`, { signal }),

  // The diary: one row per watch, newest local day first, cursor-paged.
  diary: ({ kind, id, rated, from, to, cursor, limit = 60 } = {}, signal) =>
    request('GET', `/me/watches${qs({ tmdb_kind: kind, tmdb_id: id, rated: rated ? 'true' : undefined, from, to, cursor, limit })}`, { signal }),
  watch: (id, signal) => request('GET', `/me/watches/${id}`, { signal }),
  logWatch: (input) => request('POST', '/me/watches', { body: input }),
  updateWatch: (id, input) => request('PUT', `/me/watches/${id}`, { body: input }),
  deleteWatch: (id) => request('DELETE', `/me/watches/${id}`),
  tags: (signal) => request('GET', '/me/tags', { signal }),

  // Cinema subscriptions (AMC Stubs A-List, ODEON Limitless, ...): yours and well-known plans,
  // and whether each paid off (covered tickets' face value against what the plan cost).
  subscriptions: (signal) => request('GET', '/me/subscriptions', { signal }),
  createSubscription: (body) => request('POST', '/me/subscriptions', { body }),
  updateSubscription: (id, body) => request('PUT', `/me/subscriptions/${id}`, { body }),
  deleteSubscription: (id) => request('DELETE', `/me/subscriptions/${id}`),
  subscriptionSavings: (signal) => request('GET', '/me/subscriptions/savings', { signal }),

  // Where and how a watch happened: premium formats, cinemas and their screens, streaming services.
  formats: (signal) => request('GET', '/me/formats', { signal }),
  // Closed cinemas too (they rank after open ones), so an old watch can be logged where it happened.
  venues: (q, country, signal) => request('GET', `/me/venues${qs({ q, country, include_closed: 'true', limit: 12 })}`, { signal }),
  venue: (id, signal) => request('GET', `/me/venues/${id}`, { signal }),
  createVenue: (body) => request('POST', '/me/venues', { body }),
  createScreen: (venueId, body) => request('POST', `/me/venues/${venueId}/screens`, { body }),
  services: (country, signal) => request('GET', `/services/${country}`, { signal }),

  // Shows: every show sorted into stages, episodes still to air, one show's episodes, and
  // marking runs of episodes watched (scope: episode | season | up_to | all) or unwatched.
  showQueue: (staleDays, signal) => request('GET', `/me/shows${qs({ stale_days: staleDays })}`, { signal }),
  upcoming: (days, signal) => request('GET', `/me/upcoming${qs({ days })}`, { signal }),
  // One episode: TMDB's details (live; the stored row when TMDB is out) and your watches of it.
  episode: (id, season, episode, signal) => request('GET', `/me/shows/${id}/episodes/${season}/${episode}`, { signal }),
  show: (id, includeSpecials, signal) => request('GET', `/me/shows/${id}${qs({ include_specials: includeSpecials ? 'true' : undefined })}`, { signal }),
  markEpisodes: (id, body) => request('POST', `/me/shows/${id}/watched`, { body }),
  // Deletes the watches of those episodes for good. params: { scope, season, episode, include_specials },
  // or { watch_ids } (comma-separated, at most 500) for exactly those watches.
  unmarkEpisodes: (id, params) => request('DELETE', `/me/shows/${id}/watched${qs(params)}`),

  // Lists you make yourself, films and shows mixed, in your order. lists() with a title says which
  // hold it (contains). A list comes back as { list, titles }.
  lists: ({ kind, id } = {}, signal) => request('GET', `/me/lists${qs({ tmdb_kind: kind, tmdb_id: id })}`, { signal }),
  list: (id, signal) => request('GET', `/me/lists/${id}`, { signal }),
  /** body: { name, note?, numbered?, titles?: [{ tmdb_kind, tmdb_id }] } */
  createList: (body) => request('POST', '/me/lists', { body }),
  updateList: (id, patch) => request('PATCH', `/me/lists/${id}`, { body: patch }),
  deleteList: (id) => request('DELETE', `/me/lists/${id}`),
  /** position: 1-based; left out, a title goes last. */
  addToList: (id, kind, tid, position) => request('PUT', `/me/lists/${id}/titles/${kind}/${tid}`, { body: position ? { position } : {} }),
  removeFromList: (id, kind, tid) => request('DELETE', `/me/lists/${id}/titles/${kind}/${tid}`),
  orderList: (id, titles) => request('PUT', `/me/lists/${id}/order`, { body: { titles } }),
  /** Puts every title you haven't seen on the watchlist → { added: [{ tmdb_kind, tmdb_id }] } */
  listToWatchlist: (id) => request('POST', `/me/lists/${id}/watchlist`),

  // Stats over local days (YYYY-MM-DD).
  statsSummary: (from, to, signal) => request('GET', `/me/stats/summary${qs({ from, to })}`, { signal }),
  statsCalendar: (from, to, signal) => request('GET', `/me/stats/calendar${qs({ from, to })}`, { signal }),
  statsYear: (year, signal) => request('GET', `/me/stats/year${qs({ year })}`, { signal }),
  statsRatings: (from, to, signal) => request('GET', `/me/stats/ratings${qs({ from, to })}`, { signal }),
  // Everything about your shows (kind tv) or films (movie), all time; '' for both.
  statsDetailed: (kind, signal) => request('GET', `/me/stats/detailed${qs({ kind })}`, { signal }),

  // Imports from TV Time and Suite. An upload is matched to TMDB in the background
  // (status matching -> ready), reviewed, then written (importing -> done); undo removes it.
  imports: (signal) => request('GET', '/me/imports', { signal }),
  importJob: (id, signal) => request('GET', `/me/imports/${id}`, { signal }),
  /** match: unmatched | matched | skipped | pending; kind: movie | tv */
  importItems: (id, { kind, match, limit = 50, offset = 0 } = {}, signal) =>
    request('GET', `/me/imports/${id}/items${qs({ kind, match, limit, offset })}`, { signal }),
  /** body: { tmdb_id } to match by hand, or { skip: true | false } */
  setImportItem: (id, itemId, body) => request('PUT', `/me/imports/${id}/items/${itemId}`, { body }),
  commitImport: (id) => request('POST', `/me/imports/${id}/commit`),
  retryImport: (id) => request('POST', `/me/imports/${id}/retry`),
  undoImport: (id) => request('POST', `/me/imports/${id}/undo`),
  deleteImport: (id) => request('DELETE', `/me/imports/${id}`),
  /** The export zip goes up as the request body; tz decides the local day of each watch. */
  uploadImport: (file, tz) => request('POST', `/me/imports${qs({ tz, file_name: file.name })}`, { raw: file, type: 'application/zip' }),

  // Physical media. A copy (yours: price, retailer, date, condition) of a release (shared:
  // format, discs and specs, special features, pictures; a box set has parts).
  /** filters: { format, q, tmdb_kind, tmdb_id, sort } → { items, totals } */
  discs: (filters = {}, signal) => request('GET', `/me/discs${qs(filters)}`, { signal }),
  disc: (id, signal) => request('GET', `/me/discs/${id}`, { signal }),
  lookupDisc: (barcode, signal) => request('GET', `/me/discs/lookup${qs({ barcode })}`, { signal }),
  /** body: { release_id } or { release }, plus the copy's fields and import_images */
  addDisc: (body) => request('POST', '/me/discs', { body }),
  updateDisc: (id, body) => request('PUT', `/me/discs/${id}`, { body }),
  deleteDisc: (id) => request('DELETE', `/me/discs/${id}`),
  discRelease: (id, signal) => request('GET', `/me/disc-releases/${id}`, { signal }),
  updateDiscRelease: (id, body) => request('PUT', `/me/disc-releases/${id}`, { body }),
  /** The picture goes up as the body; releaseId may be a box set's part. */
  uploadDiscImage: (releaseId, kind, file) => request('POST', `/me/disc-releases/${releaseId}/images${qs({ kind })}`, { raw: file, type: file.type || 'application/octet-stream' }),
  importDiscImage: (releaseId, kind, url) => request('POST', `/me/disc-releases/${releaseId}/images/import`, { body: { kind, url } }),
  updateDiscImage: (releaseId, imageId, body) => request('PUT', `/me/disc-releases/${releaseId}/images/${imageId}`, { body }),
  deleteDiscImage: (releaseId, imageId) => request('DELETE', `/me/disc-releases/${releaseId}/images/${imageId}`),
  discCollections: (q, signal) => request('GET', `/me/disc-collections${qs({ q })}`, { signal }),
}
