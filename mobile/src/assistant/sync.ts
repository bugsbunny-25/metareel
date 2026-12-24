import { currentAccount, subscribeSession } from '@/auth/session';
import { localDay } from '@/data/collections';
import { insightsQuery, listsQuery, showQueueQuery, watchlistQuery } from '@/data/queries';
import { readHides } from '@/data/use-hides';
import { queryClient } from '@/query/client';

import { publishSnapshot } from './native';
import { snapshotOf } from './words';

// Siri and Android's app functions answer without the app, from what it last loaded. It writes that
// down where they can read it at the same moments the widgets are refreshed. A failure keeps the last.

const FRESH = 60_000;
let last = 0;
let running: Promise<void> | null = null;
/** Asked for while one was loading: that one may have read from before the change. */
let again = false;

export function refreshAssistant(opts: { force?: boolean } = {}): Promise<void> {
  if (running) {
    again ||= !!opts.force;
    return running;
  }
  if (!opts.force && Date.now() - last < FRESH) return Promise.resolve();
  running = loadAll(opts.force ? 0 : FRESH);
  return running;
}

async function loadAll(staleTime: number) {
  // Offline or signed out mid-way: try again next time.
  await load(staleTime).catch(() => undefined);
  while (again) {
    again = false;
    await load(0).catch(() => undefined);
  }
  running = null;
}

/** staleTime: what a screen has just loaded isn't asked for again, unless something changed. */
async function load(staleTime: number) {
  const owner = currentAccount();
  if (!owner) return;
  const at = Date.now();
  const hides = await readHides();
  const country = queryClient.getQueryData<{ preferences?: { country?: string } }>(['preferences'])?.preferences?.country;
  const [shows, watchlist, lists, insights] = await Promise.all([
    queryClient.fetchQuery({ ...showQueueQuery(), staleTime }),
    queryClient.fetchQuery({ ...watchlistQuery(), staleTime }),
    queryClient.fetchQuery({ ...listsQuery(), staleTime }),
    country ? queryClient.fetchQuery({ ...insightsQuery(country), staleTime }).catch(() => null) : null,
  ]);
  const snapshot = snapshotOf({ owner, at, today: localDay(), hides, shows: shows.shows ?? [], watchlist: watchlist.titles ?? [], streaming: insights?.streaming_now, lists: lists.lists ?? [] });
  if (currentAccount() !== owner) return;
  await publishSnapshot(snapshot);
  last = at;
}

// Signing out takes your titles away from the assistants.
subscribeSession(() => {
  if (currentAccount()) return;
  last = 0;
  void (running ?? Promise.resolve()).then(() => (currentAccount() ? undefined : publishSnapshot(null))).catch(() => undefined);
});
