import { episodeCode } from '@/lib/format';

import type { OutboxItem, OutboxOp } from './outbox';
import { episodeQueued } from './settle';

// Which queued or refused write a control on screen stands for. The latest
// wins, so a new try hides the refusal before it.

/** Marks an episode, or everything up to it, watched at `endedAt` (the server skips episodes already watched). */
export function episodeOp(e: { show: string; title: string; season: number; episode: number; scope: 'episode' | 'up_to'; endedAt: string; tz: string }): OutboxOp {
  return {
    kind: 'episodes',
    method: 'POST',
    path: `/api/v1/me/shows/${e.show}/watched`,
    body: { scope: e.scope, season_number: e.season, episode_number: e.episode, include_specials: false, ended_at: e.endedAt, tz: e.tz, time_precision: 'minute' },
    label: `${e.title} ${e.scope === 'up_to' ? 'up to ' : ''}${episodeCode(e.season, e.episode)}`,
    meta: { show: e.show, season: e.season, episode: e.episode, scope: e.scope },
  };
}

/** The write behind one episode's tick: a mark (or an "up to" that covers it) or a log. */
export function episodeWrite(items: OutboxItem[], show: string | null | undefined, season?: number | null, episode?: number | null): OutboxItem | undefined {
  if (!show) return undefined;
  return items.findLast((i) => {
    if (i.kind === 'episodes') {
      if (i.status === 'pending') return episodeQueued([i], show, season, episode);
      return i.meta?.show === show && i.meta?.season === season && i.meta?.episode === episode;
    }
    return i.kind === 'watch' && i.meta?.tmdb_id === show && i.meta?.tmdb_kind === 'tv' && i.meta?.season === season && i.meta?.episode === episode;
  });
}

/** The write behind a title's Log ('watch') or Watchlist button. */
export function titleWrite(items: OutboxItem[], write: 'watch' | 'watchlist', kind: string, id: string): OutboxItem | undefined {
  return items.findLast((i) =>
    i.kind !== write ? false : write === 'watch' ? i.meta?.tmdb_kind === kind && i.meta?.tmdb_id === id : i.meta?.kind === kind && i.meta?.id === id,
  );
}

/** The write behind a title's place in one of your lists. */
export function listWrite(items: OutboxItem[], list: number, kind: string, id: string): OutboxItem | undefined {
  return items.findLast((i) => i.kind === 'list' && i.meta?.list === list && i.meta?.tmdb_kind === kind && i.meta?.tmdb_id === id);
}
