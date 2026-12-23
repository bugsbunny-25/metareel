import type { components } from '@/api/schema';
import { fromUTC, wallTime } from '@/log/zones';
import type { OutboxItem } from '@/offline';

import { diaryMonths } from './collections';

type Entry = components['schemas']['WatchEntry'];
type Input = components['schemas']['WatchInput'];

/** One line of the diary: a month's heading, or a watch (perhaps one still waiting to sync). */
export type DiaryLine = { type: 'head'; key: string; title: string } | { type: 'row'; key: string; watch: Entry; first: boolean; waiting: boolean };

/** A queued log as the diary entry it will become. */
function waitingEntry(i: OutboxItem): Entry {
  const body = (i.body ?? {}) as Input;
  const m = (i.meta ?? {}) as { title?: string; poster?: string; tmdb_kind?: 'movie' | 'tv'; tmdb_id?: string; season?: number | null; episode?: number | null; runtime?: number | null };
  const at = fromUTC(body.ended_at) ?? new Date(i.createdAt);
  // The server's rule: a watch belongs to the local day it started, so a film that ran past midnight is on the day before.
  const minutes = (body.time_precision ?? 'minute') === 'minute' ? (m.runtime ?? 0) : 0;
  const start = fromUTC(body.started_at) ?? new Date(at.getTime() - minutes * 60_000);
  return {
    client_key: body.client_key,
    subject_kind: m.episode != null ? 'episode' : 'movie',
    tmdb_kind: m.tmdb_kind,
    tmdb_id: m.tmdb_id,
    season_number: m.season,
    episode_number: m.episode,
    title: m.title ?? i.label,
    poster_path: m.poster,
    rating: body.rating,
    liked: body.liked,
    ended_at: at.toISOString(),
    watched_on: wallTime(start, body.tz).slice(0, 10),
  };
}

/**
 * The diary by month, newest first, with logs still waiting to sync already
 * where they belong. A log's client_key is its row's key before and after it
 * is saved, so the waiting row becomes the real one in place.
 */
export function diaryLines(entries: Entry[], queue: readonly OutboxItem[]): DiaryLine[] {
  const saved = new Set(entries.map((w) => w.client_key).filter(Boolean));
  const places = new Map<Entry, number>();
  const waiting = queue
    .filter((i) => i.kind === 'watch' && i.status === 'pending')
    .map((i) => {
      const w = waitingEntry(i);
      // A deleted watch on its way back goes where it was.
      const old = (i.body as Input | undefined)?.restore_id;
      if (old) places.set(w, old);
      return w;
    })
    .filter((w) => w.client_key && !saved.has(w.client_key));
  // The server's order: by day, and within a day the last one logged first.
  const all: Entry[] = [...entries];
  for (const w of waiting) {
    const i = all.findIndex((x) => {
      const day = x.watched_on ?? '';
      return day < w.watched_on! || (day === w.watched_on && (x.id ?? Infinity) < (places.get(w) ?? Infinity));
    });
    all.splice(i < 0 ? all.length : i, 0, w);
  }
  const mine = new Set(waiting);
  return diaryMonths(all).flatMap((month) => [
    { type: 'head' as const, key: `month ${month.key}`, title: month.title },
    ...month.data.map((watch, i) => ({ type: 'row' as const, key: watch.client_key || String(watch.id), watch, first: i === 0, waiting: mine.has(watch) })),
  ]);
}
