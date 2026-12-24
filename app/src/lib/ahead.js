// Ticking ahead (docs/design/app-spec.html): tick an episode with unticked ones before it and one
// line offers to tick those too. The phone's copy is mobile/src/data/ahead.ts.

/** The aired, unwatched episodes before this one: earlier seasons count, specials never do. */
export function gapBefore(seasons, season, episode, today) {
  if (season < 1) return []
  return seasons
    .filter((s) => s.season_number > 0 && s.season_number <= season)
    .flatMap((s) => s.episodes)
    .filter((e) => !e.watch_count && e.air_date && e.air_date <= today && (e.season_number < season || e.episode_number < episode))
}

const NAMED = 3
const and = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`)

/** "E4 and E5 aren’t ticked", "S1 E9 isn’t ticked", "11 earlier episodes aren’t ticked". */
export function gapText(gap, season) {
  if (gap.length > NAMED) return `${gap.length} earlier episodes aren’t ticked`
  const names = gap.map((e) => (e.season_number === season ? `E${e.episode_number}` : `S${e.season_number} E${e.episode_number}`))
  return `${and(names)} ${gap.length === 1 ? 'isn’t' : 'aren’t'} ticked`
}

// How often the offer went by unanswered, per show, in this browser. After the second it stops.
const LET_PASS = 2
const key = (user) => `metareel.ahead.${user}`
const read = (user) => {
  try {
    return JSON.parse(localStorage.getItem(key(user)) ?? '{}') ?? {}
  } catch {
    return {}
  }
}
export const offersGap = (user, show) => (read(user)[show] ?? 0) < LET_PASS
export function passedGap(user, show) {
  const all = read(user)
  all[show] = (all[show] ?? 0) + 1
  try {
    localStorage.setItem(key(user), JSON.stringify(all))
  } catch {
    // no storage: it may be offered again
  }
}
