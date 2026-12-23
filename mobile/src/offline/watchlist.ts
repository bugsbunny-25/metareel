import type { OutboxItem } from './outbox';

/**
 * Whether a title shows as on the watchlist: the last queued change for it
 * when one is waiting to be sent, else what the server said. A queued log or
 * tick counts too, since watching a title takes it off the list.
 */
export function watchlistShown(items: OutboxItem[], kind: string, id: string, server: boolean): boolean {
  let on = server;
  for (const i of items) {
    if (i.status !== 'pending') continue;
    if (i.kind === 'watchlist' && i.meta?.kind === kind && i.meta?.id === id) on = !!i.meta?.on;
    else if (i.kind === 'watch' && i.meta?.tmdb_kind === kind && i.meta?.tmdb_id === id) on = false;
    else if (i.kind === 'episodes' && kind === 'tv' && i.meta?.show === id) on = false;
  }
  return on;
}
