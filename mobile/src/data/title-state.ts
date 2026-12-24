import { starText } from '@/lib/format';
import type { OutboxItem } from '@/offline/outbox';
import { watchlistShown } from '@/offline/watchlist';

/** What the server keeps about you and a title (/me/titles), as far as the marks need it. */
export type LibraryState = {
  watch_count?: number;
  favorite?: boolean;
  status?: string | null;
  rating?: number | null;
  last_watched_at?: string | null;
  poster_path?: string | null;
  episodes_watched?: number;
};

/** A show's episodes seen and aired (the show queue, or the show page's own progress). */
export type Progress = { watched_episodes?: number; aired_episodes?: number } | null;

export type TitleState = {
  /** A film you've seen, or a show with nothing aired left to see. */
  watched: boolean;
  /** Watched, or a show you're part-way through: the watchlist isn't offered. */
  started: boolean;
  onWatchlist: boolean;
  /** "Watched · ★★★★ · 12 Nov", "Watching · 17 of 18", "On your watchlist"; empty when there's nothing to say. */
  text: string;
  /** The same without your rating, date or episode counts, for rows with their own numbers. */
  short: string;
};

const times = (n: number) => (n === 2 ? ' twice' : n > 2 ? ` ${n} times` : '');

/** "12 Nov", with the year when it isn't this one. The server's times are UTC without a zone. */
export function watchedDay(at?: string | null, now = new Date()): string {
  if (!at) return '';
  const d = new Date(/Z|[+-]\d\d:?\d\d$/.test(at) ? at : `${at.replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

/**
 * Where you stand with a title, in one place so every screen says the same:
 * the server's state plus what still waits in the outbox (a queued log or
 * tick counts as watched at once; its count follows when it's sent).
 */
export function titleState(kind: 'movie' | 'tv', id: string, server: LibraryState | null | undefined, items: OutboxItem[], progress?: Progress): TitleState {
  const queued = items.filter(
    (i) => i.status === 'pending' && ((i.kind === 'watch' && i.meta?.tmdb_kind === kind && i.meta?.tmdb_id === id) || (kind === 'tv' && i.kind === 'episodes' && i.meta?.show === id)),
  );
  const onWatchlist = watchlistShown(items, kind, id, server?.status === 'watchlist');
  const count = server?.watch_count ?? 0;
  let watched: boolean;
  let started: boolean;
  let text = '';
  let short = '';

  if (kind === 'movie') {
    watched = count > 0 || server?.status === 'completed' || queued.length > 0;
    started = watched || server?.status === 'watching';
    if (watched) {
      const last = queued.at(-1)?.meta;
      const rating = (last?.rating as number | null | undefined) ?? server?.rating;
      const at = (last?.ended_at as string | undefined) ?? server?.last_watched_at;
      short = `Watched${times(count)}`;
      text = onWatchlist ? short : [short, starText(rating), watchedDay(at)].filter(Boolean).join(' · ');
    } else if (started) {
      text = short = 'Watching';
    }
  } else {
    const seen = progress?.watched_episodes ?? server?.episodes_watched ?? 0;
    const aired = progress?.aired_episodes ?? 0;
    // The counts decide when they're known, so a new episode makes a finished show "Watching" again.
    watched = aired > 0 && seen > 0 ? seen >= aired : server?.status === 'completed';
    started = watched || seen > 0 || count > 0 || queued.length > 0 || server?.status === 'watching';
    if (started) {
      const word = watched ? 'Watched' : server?.status === 'on_hold' ? 'On hold' : server?.status === 'dropped' ? 'Dropped' : 'Watching';
      const n = watched ? (aired > 1 ? `all ${aired}` : '') : seen && aired ? `${seen} of ${aired}` : seen ? `${seen} ${seen === 1 ? 'episode' : 'episodes'}` : '';
      short = word;
      text = [word, n].filter(Boolean).join(' · ');
    }
  }

  if (onWatchlist) {
    text = text ? `${text} · to see again` : 'On your watchlist';
    short = short ? `${short} · to see again` : 'On your watchlist';
  }
  return { watched, started, onWatchlist, text, short };
}

/** The watchlist button belongs on titles you haven't started, and on any already on the list (to take it off). */
export const offersWatchlist = (s: TitleState) => s.onWatchlist || !s.started;
