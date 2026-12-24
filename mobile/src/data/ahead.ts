import Storage from 'expo-sqlite/kv-store';

import { currentSession } from '@/auth/session';
import { AHEAD_KEY } from '@/auth/user-data';

// Ticking ahead (docs/design/app-spec.html): tick an episode with unticked ones before it and one
// line offers to tick those too. The web's copy is app/src/lib/ahead.js.

type Ep = { season_number?: number; episode_number?: number; watch_count?: number; air_date?: string | null };
type Season = { season_number?: number; episodes?: Ep[] | null };

/** The aired, unwatched episodes before this one: earlier seasons count, specials never do. */
export function gapBefore<E extends Ep>(seasons: { season_number?: number; episodes?: E[] | null }[], season: number, episode: number, today: string): E[] {
  if (season < 1) return [];
  return seasons
    .filter((s: Season) => (s.season_number ?? 0) > 0 && s.season_number! <= season)
    .flatMap((s) => s.episodes ?? [])
    .filter((e) => !e.watch_count && !!e.air_date && e.air_date <= today && (e.season_number! < season || e.episode_number! < episode));
}

const NAMED = 3;
const and = (list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);

/** "E4 and E5 aren’t ticked", "S1 E9 isn’t ticked", "11 earlier episodes aren’t ticked". */
export function gapText(gap: Ep[], season: number): string {
  if (gap.length > NAMED) return `${gap.length} earlier episodes aren’t ticked`;
  const names = gap.map((e) => (e.season_number === season ? `E${e.episode_number}` : `S${e.season_number} E${e.episode_number}`));
  return `${and(names)} ${gap.length === 1 ? 'isn’t' : 'aren’t'} ticked`;
}

// How often the offer went by unanswered, per show, on this phone. After the second it stops.
const LET_PASS = 2;
function read(): Record<string, number> {
  try {
    return (JSON.parse(Storage.getItemSync(AHEAD_KEY) ?? '{}') as Record<string, number>) ?? {};
  } catch {
    return {};
  }
}
export const offersGap = (show: string) => (read()[show] ?? 0) < LET_PASS;
export function passedGap(show: string) {
  if (!currentSession()) return; // signed out meanwhile: it isn't the next account's
  const all = read();
  all[show] = (all[show] ?? 0) + 1;
  try {
    Storage.setItemSync(AHEAD_KEY, JSON.stringify(all));
  } catch {
    // Not kept: it may be offered again.
  }
}
