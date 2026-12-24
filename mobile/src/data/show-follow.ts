import type { components } from '@/api/schema';
import type { FollowRules, Phase } from '@/lib/follow';
import { HOLD_DONE_MS, HOLD_FILM_MS, HOLD_TICK_MS } from '@/lib/motion';
import type { SaveState } from '@/offline/save-state';

type Show = components['schemas']['ShowQueueItem'];
type Film = NonNullable<components['schemas']['TrackedTitleState']>;

// How lists of shows and films follow a tick (see lib/follow.ts). Keys carry
// a prefix per screen: the screen reader's focus targets share one registry.

/** Shows with an episode to watch; `prefix` keeps Tonight's rows apart from TV's. */
export const showRules = (prefix: string): FollowRules<Show> => ({
  key: (s) => `${prefix}${s.tmdb_id}`,
  writeKey: (i) => {
    const id = i.kind === 'episodes' ? i.meta?.show : i.kind === 'watch' && i.meta?.tmdb_kind === 'tv' ? i.meta?.tmdb_id : null;
    return id ? `${prefix}${id as string}` : null;
  },
  stays: (s) => !!s.next_episode,
  same: (a, b) => a.next_episode?.season_number === b.next_episode?.season_number && a.next_episode?.episode_number === b.next_episode?.episode_number,
  hold: HOLD_TICK_MS,
  done: HOLD_DONE_MS,
});

export const FILM_RULES: FollowRules<Film> = {
  key: (f) => `f${f.tmdb_id}`,
  writeKey: (i) => (i.kind === 'watch' && i.meta?.tmdb_kind === 'movie' ? `f${i.meta.tmdb_id as string}` : null),
  stays: () => true,
  same: () => true,
  hold: HOLD_FILM_MS,
  done: 0,
};

/** A row's tick: drawn while its write is out, solid once it's in and holding. */
export function tickOf(save: SaveState, phase: Phase | undefined): 'idle' | 'saving' | 'saved' {
  if (phase) return 'saved';
  return save === 'saving' || save === 'waiting' ? 'saving' : 'idle';
}

/** The line under a ticked row, until the next thing takes its place. A solid ring is never "waiting". */
export const savedText = (save: SaveState, tick: ReturnType<typeof tickOf>, what = 'Watched') => (save === 'waiting' && tick !== 'saved' ? `${what} · waiting to sync` : what);

/** A show's progress with its tick counted, so the bar moves at once and doesn't move again when the reply lands. */
export function percentWith(s: { watched_episodes?: number; aired_episodes?: number; percent?: number }, ticked: boolean): number {
  if (!ticked || !s.aired_episodes) return s.percent ?? 0;
  return Math.min(100, (((s.watched_episodes ?? 0) + 1) / s.aired_episodes) * 100);
}

