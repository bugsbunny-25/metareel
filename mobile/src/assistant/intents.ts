import { router } from 'expo-router';

import { currentAccount } from '@/auth/session';
import { deviceTimeZone } from '@/lib/format';
import { enqueue, episodeQueued, outbox, outboxOwner } from '@/offline';
import { episodeOp } from '@/offline/writes';

import { type Action, pendingActions, removeAction } from './native';

// What was said while the app was closed waits in the phone's own store. The app queues it in the
// outbox when it runs, with the time it was said, like the widgets' ticks.

/** Asking to open something is for now: found later, it would open out of nowhere. */
const OPEN_WITHIN_MS = 60_000;
const text = (v: unknown) => (typeof v === 'string' ? v : '');

/** Does one action. Doing the same one twice changes nothing: it is taken off the list only afterwards. */
export function runAction(a: Action, now = Date.now()) {
  const p = a.params;
  if (a.name === 'search' || a.name === 'openList') {
    if (now - a.createdAt > OPEN_WITHIN_MS || !currentAccount()) return;
    if (a.name === 'search') router.push({ pathname: '/search', params: { q: text(p.text) } });
    else if (p.owner === currentAccount()) router.push({ pathname: '/list/[id]', params: { id: text(p.id) } });
    return;
  }
  // The queue belongs to one account, also after it signed out. Anyone else's is dropped.
  if (!p.owner || p.owner !== outboxOwner()) return;
  const endedAt = new Date(a.createdAt).toISOString();
  if (a.name === 'markWatched') {
    const [show, season, episode] = [text(p.show), Number(p.season), Number(p.episode)];
    if (!show || !episode || episodeQueued(outbox.items(), show, season, episode)) return;
    enqueue(episodeOp({ show, title: text(p.title), season, episode, scope: 'episode', endedAt, tz: deviceTimeZone() }));
  } else if (a.name === 'logFilm') {
    const id = text(p.id);
    if (!id) return;
    enqueue({
      kind: 'watch',
      method: 'POST',
      path: '/api/v1/me/watches',
      // The key makes a second try the same watch, not another.
      body: { tmdb_kind: 'movie', tmdb_id: id, ended_at: endedAt, tz: deviceTimeZone(), time_precision: 'minute', client_key: a.id },
      label: text(p.title) || 'Film',
      meta: { title: text(p.title), ended_at: endedAt, tmdb_kind: 'movie', tmdb_id: id },
    });
  }
}

let running: Promise<void> = Promise.resolve();
/** Takes what is waiting, one after the other. */
export function takeActions(): Promise<void> {
  running = running.then(async () => {
    for (const a of await pendingActions()) {
      runAction(a);
      await removeAction(a.id);
    }
  }).catch(() => undefined);
  return running;
}
