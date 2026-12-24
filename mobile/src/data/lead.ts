import type { components } from '@/api/schema';
import { dayHeading, episodeCode } from '@/lib/format';
import type { FollowRules } from '@/lib/follow';
import { HOLD_FILM_MS } from '@/lib/motion';
import type { NowShowingSession } from '@/nowshowing';

import { daysUntil, localDay, moviesSplit, onMyServices } from './collections';
import { HIDE_ALL, type Hides, nameAfterCode } from './spoilers';

type Show = components['schemas']['ShowQueueItem'];
type Film = components['schemas']['TrackedTitleState'];
type Streaming = NonNullable<components['schemas']['WatchlistInsights']['streaming_now']>;

/** One thing to watch tonight, and why it was picked. */
export type Pick = {
  key: string;
  why: 'now' | 'aired' | 'recent' | 'film';
  reason: string;
  kind: 'movie' | 'tv';
  id: string;
  title: string;
  poster?: string | null;
  /** The episode to watch, for a show. */
  season?: number;
  episode?: number;
  episodeName?: string;
  runtime?: number | null;
  service?: string;
  /** Another show in progress: never offered, but one already on the card stays when a newer tick overtakes it. */
  spare?: boolean;
};

/** An episode counts as just aired up to this many days ago. */
const JUST_AIRED_DAYS = 2;

const aired = (days: number) => (days === 0 ? 'aired today' : days === -1 ? 'aired yesterday' : `aired ${-days} days ago`);
const utc = (at: string) => new Date(/Z|[+-]\d\d:?\d\d$/.test(at) ? at : `${at.replace(' ', 'T')}Z`);
/** "Today" and "Yesterday" inside a sentence; a weekday or month keeps its capital. */
const spokenDay = (at: string, today: string) => {
  const day = dayHeading(localDay(utc(at)), new Date(`${today}T12:00:00`));
  return day === 'Today' || day === 'Yesterday' ? day.toLowerCase() : day;
};

/**
 * What to suggest on Tonight, best first (docs/design/app-spec.html, M01): the title
 * now showing; episodes that aired in the last two days; the show ticked most
 * recently; watchlist films on a service you pay for.
 */
export function leadPicks({
  now,
  shows = [],
  watchlist = [],
  streaming = [],
  today,
  hides = HIDE_ALL,
}: {
  now?: NowShowingSession | null;
  shows?: Show[];
  watchlist?: Film[];
  streaming?: Streaming;
  today: string;
  hides?: Hides;
}): Pick[] {
  const out = new Map<string, Pick>();
  const add = (p: Omit<Pick, 'key'>) => {
    const key = `${p.kind}:${p.id}`;
    if (p.id && !out.has(key)) out.set(key, { ...p, key });
  };

  if (now) add({ why: 'now', reason: 'Now showing', kind: now.kind, id: now.id, title: now.title, poster: now.poster, runtime: now.runtime });

  const waiting = shows.filter((s) => s.next_episode && s.stage !== 'on_hold' && s.stage !== 'dropped' && s.stage !== 'caught_up');
  const show = (s: Show, why: Pick['why'], reason: string, spare?: boolean) =>
    add({
      why,
      reason,
      kind: 'tv',
      id: s.tmdb_id ?? '',
      title: s.title ?? '',
      poster: s.poster_path,
      season: s.next_episode!.season_number ?? 0,
      episode: s.next_episode!.episode_number ?? 1,
      episodeName: nameAfterCode(s.next_episode!, hides),
      ...(spare ? { spare } : {}),
    });

  waiting
    .map((s) => ({ s, days: s.next_episode!.air_date ? daysUntil(s.next_episode!.air_date, today) : -Infinity }))
    .filter(({ days }) => days <= 0 && days >= -JUST_AIRED_DAYS)
    .sort((a, b) => b.days - a.days)
    .forEach(({ s, days }) => show(s, 'aired', `New episode · ${aired(days)}`));

  waiting
    .filter((s) => (s.stage === 'watching' || s.stage === 'new_episodes') && s.last_watched_at && !out.has(`tv:${s.tmdb_id}`))
    .sort((a, b) => utc(b.last_watched_at!).getTime() - utc(a.last_watched_at!).getTime())
    .forEach((s, i) => show(s, 'recent', `Carry on · last watched ${spokenDay(s.last_watched_at!, today)}`, i > 0));

  for (const f of onMyServices(moviesSplit(watchlist, today).toWatch, streaming)) {
    const on = streaming.find((h) => h.on_my_services && h.tmdb_kind === 'movie' && h.tmdb_id === f.tmdb_id);
    add({ why: 'film', reason: 'Streaming now · on your watchlist', kind: 'movie', id: f.tmdb_id ?? '', title: f.title ?? '', poster: f.poster_path, runtime: f.runtime, service: on?.provider_name });
  }
  return [...out.values()];
}

/** What this visit has shown: the pick on the card, and those passed over. */
export type Visit = { at: string | null; passed: readonly string[] };
export const NEW_VISIT: Visit = { at: null, passed: [] };

/**
 * The pick to draw. The one on the card stays while it is still a pick, so
 * refreshed data never swaps it under a finger; only a title that starts
 * showing goes ahead of it. `more`: there is something else to step to.
 */
export function choosePick(picks: readonly Pick[], visit: Visit): { pick: Pick | undefined; more: boolean } {
  const fresh = picks.filter((p) => !p.spare && !visit.passed.includes(p.key));
  const pick = fresh.find((p) => p.why === 'now') ?? picks.find((p) => p.key === visit.at) ?? fresh[0];
  return { pick, more: fresh.some((p) => p.key !== pick?.key) };
}

/** "Something else": passes over what is on the card. */
export const passOver = (visit: Visit, key: string): Visit => ({ at: null, passed: [...visit.passed, key] });

/** How the card follows a log made from it: your stars show, then the next episode or the next pick rolls in. */
export const LEAD_RULES: FollowRules<Pick> = {
  key: (p) => p.key,
  writeKey: (i) => {
    if (i.kind === 'episodes') return i.meta?.show ? `tv:${i.meta.show as string}` : null;
    return i.kind === 'watch' && i.meta?.tmdb_id ? `${i.meta.tmdb_kind as string}:${i.meta.tmdb_id as string}` : null;
  },
  stays: () => true,
  same: (a, b) => a.season === b.season && a.episode === b.episode && (a.why === 'now') === (b.why === 'now'),
  hold: HOLD_FILM_MS,
  done: 0,
};

/** The line under the title. */
export function pickFacts(p: Pick, about: { runtime?: string; imdb?: number | null; now?: string }): string {
  if (p.why === 'now') return about.now ?? '';
  if (p.kind === 'tv') return [episodeCode(p.season, p.episode), p.episodeName].filter(Boolean).join(' · ');
  return [about.runtime, about.imdb ? `IMDb ${about.imdb.toFixed(1)}` : '', p.service ? `on ${p.service}` : ''].filter(Boolean).join(' · ');
}
