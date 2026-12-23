import type { OutboxItem } from './outbox';
import { episodeQueued } from './settle';

// Which queued or refused write a control on screen stands for. The latest
// wins, so a new try hides the refusal before it.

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
