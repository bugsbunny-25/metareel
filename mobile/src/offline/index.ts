import Storage from 'expo-sqlite/kv-store';
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { apiRequest } from '@/api/client';
import { apiFetch, currentSession, subscribeSession, waitForSession } from '@/auth/session';
import { refreshAssistant } from '@/assistant/sync';
import { announce } from '@/lib/announce';
import { errorHaptic } from '@/lib/haptics';
import { queryClient } from '@/query/client';
import { deviceTimeZone } from '@/lib/format';
import { connectWidgetTicks, refreshWidgets } from '@/widgets/sync';

import { classify, type FlushResult, Outbox, type OutboxItem, type OutboxKind, type OutboxOp } from './outbox';
import { episodeQueued, settleEpisodes, settleList, settleWatch, settleWatchlist } from './settle';
import { SessionTracker } from './session-tracker';
import { SQLiteStore } from './sqlite-store';
import { putBack, readReply, undo } from './undo';
import { episodeOp } from './writes';

export type { OutboxItem, OutboxKind, OutboxOp };
export { episodeQueued } from './settle';
export { inListShown, listTitlesShown } from './lists';
export { watchlistShown } from './watchlist';
export { episodeWrite, listWrite, titleWrite } from './writes';

const titleOf = (i: OutboxOp) => `${(i.meta?.tmdb_kind ?? i.meta?.kind) as string}:${(i.meta?.tmdb_id ?? i.meta?.id) as string}`;
const sameTitle = (a: OutboxOp, b: OutboxOp) => titleOf(a) === titleOf(b);

async function settle(op: OutboxItem) {
  const invalidate = (queryKey: readonly unknown[]) => queryClient.invalidateQueries({ queryKey });
  if (op.kind === 'watchlist') await settleWatchlist(op, invalidate);
  if (op.kind === 'list') await settleList(op, invalidate);
  if (op.kind === 'watch') await settleWatch(op, invalidate);
  // Only the last of an Undo's writes: until then the title isn't back to what it was.
  if (op.kind === 'undo' && !outbox.items().some((i) => i.id > op.id && i.status === 'pending' && sameTitle(i, op))) await settleWatch(op, invalidate);
  if (op.kind === 'episodes') await settleEpisodes(op, outbox.items(), invalidate);
}

async function send(op: OutboxItem) {
  let res: Response;
  try {
    res = await apiFetch(apiRequest(op.method, op.path, op.body));
  } catch (e) {
    undo.notSent(op.id, false);
    throw e;
  }
  // The watch it takes back, or the title it takes out of a list, is gone already: that is what was wanted.
  if ((op.kind === 'undo' || (op.kind === 'list' && op.method === 'DELETE')) && res.status === 404) return { status: 204 };
  if (res.ok) {
    let reply = null;
    if (op.kind === 'watch' || op.kind === 'episodes') {
      try {
        reply = readReply(await res.json());
      } catch {
        // No answer to read: there is nothing to take back by.
      }
    }
    undo.sent(op.id, reply);
    // A deleted watch logged again takes a title it was on the watchlist with off it.
    if (op.meta?.relog && reply?.before?.status === 'watchlist') {
      enqueue(putBack({ kind: op.meta.tmdb_kind as 'movie' | 'tv', id: op.meta.tmdb_id as string, title: op.meta.title as string }, reply.before));
    }
    // Before the item leaves the queue: see settle.ts. Not in the background: no screen is
    // waiting, and React Native stops timers there, so this would hold the queue until the app is back.
    if (AppState.currentState !== 'background') await settle(op);
  } else undo.notSent(op.id, classify(res.status) === 'reject');
  let error: string | undefined;
  if (!res.ok) {
    try {
      error = ((await res.json()) as { error?: string }).error;
    } catch {
      // No JSON body: the status says enough.
    }
  }
  return { status: res.status, error };
}

export const outbox = new Outbox(
  new SQLiteStore(),
  send,
  Date.now,
  () => {
    // Something reached the server: once per flush, let the screens on show
    // refetch (the rest are marked stale). Not scoped by key: a watch log
    // changes the diary, stats, home, the title, the show and lists alike.
    // Not after a sign-out during the run: the cache is the next account's.
    if (currentSession()) void queryClient.invalidateQueries();
  },
  // The head of the queue is due again after its backoff.
  () => void flushOutbox(),
);

/**
 * Sends what is queued, when signed in. Safe to call often. `force` skips the
 * retry backoff (the user asked, or the network just came back).
 */
export async function flushOutbox(opts?: { force?: boolean }) {
  if (!currentSession()) return;
  try { await waitForSession(); } catch { return; }
  return outbox.flush(opts).then(finished);
}

// Flushes asked for during a run share its result: report it once.
let reported: FlushResult | null = null;
function finished(r: FlushResult) {
  if (r === reported) return;
  reported = r;
  if (r.failed) {
    errorHaptic();
    announce("Didn't save. Retry is available.");
  }
  // A log or a tick changes what the widgets show and Siri says; a refused one no longer waits.
  if ((r.sent || r.failed) && currentSession()) {
    void refreshWidgets({ force: true });
    void refreshAssistant({ force: true });
  }
}

/** Sends a refused write again (Retry on its row or on the floating line). */
export function retryWrite(id: number) {
  return outbox.retry(id).then(finished);
}

/** Queue a write and try to send it right away. Returns its place in the queue, for Undo. */
export function enqueue(op: OutboxOp): number {
  const id = outbox.enqueue(op);
  void flushOutbox();
  return id;
}
connectWidgetTicks({
  waiting: (r) => episodeQueued(outbox.items(), r.show, r.season, r.episode),
  add: (t) => {
    if (episodeQueued(outbox.items(), t.show, t.season, t.episode)) return;
    enqueue(episodeOp({ ...t, scope: 'episode', endedAt: t.tickedAt, tz: deviceTimeZone() }));
  },
});
undo.connect({ sending: outbox.sending, discard: (id) => outbox.discard(id), enqueue });

// Queued writes belong to the account that made them: when a different
// user signs in, they are dropped; the same user gets them sent.
const OWNER_KEY = 'outbox.owner';
/** Whose queue it is, also while they are signed out. */
export function outboxOwner(): string | null {
  try {
    return Storage.getItemSync(OWNER_KEY);
  } catch {
    return null;
  }
}
const sessions = new SessionTracker();
subscribeSession(() => {
  const s = currentSession();
  if (!s) {
    // Signed out: no retries until someone signs in (that flush re-arms it).
    outbox.cancelWake();
    undo.clear();
    sessions.signedOut();
    return;
  }
  const owner = `${s.server}#${s.user.id}`;
  const newSession = sessions.signedIn(owner);
  let previous: string | null = null;
  try {
    previous = Storage.getItemSync(OWNER_KEY);
    if (previous !== owner) Storage.setItemSync(OWNER_KEY, owner);
  } catch {
    // Without the owner record, keep the queue rather than lose writes.
  }
  if (previous && previous !== owner) outbox.clear();
  // A new session forces its flush: a normal one would join a run the old
  // session left settling (a 401 mid-send), which then ends without arming
  // the wake-up timer because the sign-out cancelled it. A forced one queues
  // after that run and arms the timer for this session.
  void flushOutbox(newSession ? { force: true } : undefined);
});

export function useOutbox(): OutboxItem[] {
  return useSyncExternalStore(outbox.subscribe, outbox.items);
}

/**
 * Whether a tick for this episode (or, without season, any episode of the
 * show) is waiting to be sent: the control shows it as pending until then.
 */
export function useEpisodeQueued(show: string | null | undefined, season?: number | null, episode?: number | null): boolean {
  return episodeQueued(useOutbox(), show, season, episode);
}
