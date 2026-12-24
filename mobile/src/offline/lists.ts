import type { components } from '@/api/schema';

import type { OutboxItem } from './outbox';

type ListTitle = components['schemas']['UserListTitle'];

/** Whether a title shows as in a list: the last queued change for it, else what the server said. */
export function inListShown(items: OutboxItem[], list: number, kind: string, id: string, server: boolean): boolean {
  let on = server;
  for (const i of items) {
    if (i.status === 'pending' && i.kind === 'list' && i.meta?.list === list && i.meta?.tmdb_kind === kind && i.meta?.tmdb_id === id) on = !!i.meta?.on;
  }
  return on;
}

/** A list's titles with the queued changes in: what was taken out is gone, what was put in is there. */
export function listTitlesShown(items: OutboxItem[], list: number, titles: readonly ListTitle[]): ListTitle[] {
  let out = [...titles];
  for (const i of items) {
    if (i.status !== 'pending' || i.kind !== 'list' || i.meta?.list !== list) continue;
    const kind = i.meta.tmdb_kind as 'movie' | 'tv';
    const id = i.meta.tmdb_id as string;
    const is = (t: ListTitle) => t.tmdb_kind === kind && t.tmdb_id === id;
    if (!i.meta.on) out = out.filter((t) => !is(t));
    else if (!out.some(is)) {
      const at = (i.meta.position as number | null) ?? out.length + 1;
      out.splice(Math.max(0, at - 1), 0, {
        tmdb_kind: kind,
        tmdb_id: id,
        title: i.meta.title as string | undefined,
        poster_path: (i.meta.poster as string | null) ?? undefined,
        release_date: (i.meta.release_date as string | null) ?? undefined,
        status: '' as ListTitle['status'],
        watch_count: 0,
        episodes_watched: 0,
        watched_episodes: 0,
        aired_episodes: 0,
        seen: false,
        added_at: new Date(i.createdAt).toISOString(),
      });
    }
  }
  return out;
}
