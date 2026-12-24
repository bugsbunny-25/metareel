import type { OutboxItem, OutboxOp } from './outbox';

/** The longest a send waits for its screens to refetch before the queue moves on. */
export const SETTLE_MS = 2000;

/**
 * One macrotask. TanStack Query hands refetched data to the screens on a
 * setTimeout(0) (its notifyManager), after invalidateQueries has resolved:
 * waiting one more task lets the screens get the new data before the outbox
 * drops the item, so there's no frame of neither pending nor refetched.
 */
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Waits for `work`, but no longer than `ms`, and never fails: a slow or
 * failed refetch must not hold back (or break) the rest of the outbox.
 */
export function bounded(work: Promise<unknown>, ms = SETTLE_MS): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work.then(nextTask, nextTask),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Whether an episode write is queued for this show (or episode), including "up to" marks that cover it (across earlier regular seasons too). */
export function episodeQueued(items: OutboxItem[], show: string | null | undefined, season?: number | null, episode?: number | null): boolean {
  if (!show) return false;
  return items.some((q) => {
    if (q.kind !== 'episodes' || q.status !== 'pending' || q.meta?.show !== show) return false;
    if (season == null) return true;
    const qs = Number(q.meta?.season);
    if (q.meta?.scope === 'up_to') {
      // Server's up_to marks every aired regular episode in earlier seasons as well as up to episode in season.
      if (season > 0 && qs > season) return true;
      return qs === season && episode != null && Number(q.meta?.episode) >= episode;
    }
    return q.meta?.season === season && q.meta?.episode === episode;
  });
}

type Invalidate = (queryKey: readonly unknown[]) => Promise<unknown>;

/**
 * An episode tick shows as pending until it's sent (see episodeQueued).
 * Before the item leaves the queue, refetch the show, its episode and the show queue, so
 * the tick goes from pending straight to watched (and Up next to the next
 * episode) instead of flashing back to unwatched until the refetch lands.
 *
 * `items` is the queue as it stands, the item being sent still in it. When
 * another episode write for the same show waits behind this one, skip: the
 * last one settles. Bounded by `ms`.
 */
export function settleEpisodes(op: OutboxOp, items: OutboxItem[], invalidate: Invalidate, ms = SETTLE_MS): Promise<void> {
  const show = (op.meta ?? {}).show as string | undefined;
  if (!show) return Promise.resolve();
  const forShow = items.filter((i) => i.status === 'pending' && i.kind === 'episodes' && i.meta?.show === show).length;
  if (forShow > 1) return Promise.resolve();
  return bounded(Promise.all([invalidate(['show', show]), invalidate(['episode', show]), invalidate(['shows']), invalidate(['library'])]), ms);
}

/**
 * A watchlist change shows its queued value until it's sent (see
 * watchlistShown). Before the item leaves the queue, refetch what that title's
 * screens read, so the button goes from the queued value straight to the
 * server's instead of flashing back to the old one in between. Bounded by `ms`.
 */
export function settleWatchlist(op: OutboxOp, invalidate: Invalidate, ms = SETTLE_MS): Promise<void> {
  const { kind, id } = (op.meta ?? {}) as { kind?: string; id?: string };
  if (!kind || !id) return Promise.resolve();
  return bounded(
    Promise.all([invalidate(['my-title', kind, id]), kind === 'tv' ? invalidate(['show', id]) : null, invalidate(['watchlist']), invalidate(['library'])]),
    ms,
  );
}

/** A title put in or taken out of a list: refetch the list and the lists before the queued value goes. Bounded by `ms`. */
export function settleList(op: OutboxOp, invalidate: Invalidate, ms = SETTLE_MS): Promise<void> {
  return bounded(Promise.all([invalidate(['list', op.meta?.list]), invalidate(['lists'])]), ms);
}

/**
 * A queued log shows its title as watched (see titleState). Before the item
 * leaves the queue, refetch what says so, so "Watched" (and its row in the
 * diary) doesn't flash away until the refetch lands. Bounded by `ms`.
 */
export function settleWatch(op: OutboxOp, invalidate: Invalidate, ms = SETTLE_MS): Promise<void> {
  const { tmdb_kind: kind, tmdb_id: id } = (op.meta ?? {}) as { tmdb_kind?: string; tmdb_id?: string };
  if (!kind || !id) return Promise.resolve();
  return bounded(
    Promise.all([
      invalidate(['my-title', kind, id]),
      ...(kind === 'tv' ? [invalidate(['show', id]), invalidate(['episode', id]), invalidate(['shows'])] : []),
      invalidate(['watchlist']),
      invalidate(['library']),
      invalidate(['diary']),
    ]),
    ms,
  );
}
