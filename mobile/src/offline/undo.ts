import { useSyncExternalStore } from 'react';

import type { OutboxOp } from './outbox';

// Undo (docs/design/app-spec.html, Undo): the last thing you did, on the floating line for
// a few seconds. A change still in the queue is simply taken out of it. One
// the server already has is taken back with writes of its own, which wait in
// the same queue, so an Undo pressed as the signal drops still arrives.

/** What the server said it did: the watches it stored, and the title's status before. */
export type Reply = { ids: number[]; before: Before | null };
export type Before = { status?: string | null; watchlist_position?: number | null };

type Act = {
  id: number;
  text: string;
  /** Its write in the outbox; null when it's already done. */
  item: number | null;
  /** The writes that take it back, once the server has it. */
  back: (reply: Reply | null) => OutboxOp[];
  reply?: Reply | null;
  /** What was done just before it, and is taken back with it. */
  first?: Act;
  ask?: Ask;
};
/** Something the line offers in place of Undo. `passed`: it went away unanswered. */
export type Ask = { label: string; run: () => void; passed: () => void };
export type UndoLine = { id: number; text: string; action?: string };

type Queue = {
  /** The item on its way to the server right now. */
  sending: () => number | null;
  discard: (id: number) => void;
  enqueue: (op: OutboxOp) => void;
};

/** How long lists let rows slide after Undo is pressed: a round trip and the motion. */
const PLAY_MS = 3000;

export class Undo {
  private act: Act | null = null;
  /** Pressed while its write was on its way: what to do when the answer comes. */
  private wanted = new Map<number, Act>();
  private next = 1;
  private listeners = new Set<() => void>();
  private snapshot: UndoLine | null = null;
  private playTimer: ReturnType<typeof setTimeout> | null = null;
  playing = false;

  private queue: Queue | null = null;

  /** The outbox it works with (offline/index.ts). */
  connect(queue: Queue) {
    this.queue = queue;
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };
  line = () => this.snapshot;
  isPlaying = () => this.playing;

  private show(act: Act | null, answered = false) {
    const ask = this.act?.ask;
    this.act = act;
    this.snapshot = act && { id: act.id, text: act.text, ...(act.ask ? { action: act.ask.label } : {}) };
    if (!answered) ask?.passed();
    this.listeners.forEach((l) => l());
  }

  /** Offers to take back what was just done; it replaces the offer before it. */
  offer(text: string, item: number | null, back: Act['back']) {
    this.show({ id: this.next++, text, item, back });
  }

  /** Asks something in place of the offer. Its answer calls `also`, and one Undo then covers both. */
  ask(text: string, item: number | null, back: Act['back'], ask: Ask) {
    this.show({ id: this.next++, text, item, back, ask });
  }

  private answered: Act | null = null;
  /** From an answer: what it did, undone together with what the line was about. */
  also(text: string, item: number | null, back: Act['back']) {
    this.show({ id: this.next++, text, item, back, first: this.answered ?? undefined }, true);
  }

  /** Takes the offer away: its time is up, or something that can't be undone came after it. */
  dismiss = (id?: number) => {
    if (this.act && (id == null || this.act.id === id)) this.show(null);
  };

  /** Another account, or none: nothing of the last one's may be undone. */
  clear() {
    this.wanted.clear();
    if (this.playTimer) clearTimeout(this.playTimer);
    this.playing = false;
    this.show(null, true);
  }

  /** Undoes the line on show, or answers what it asks. */
  press = () => {
    const act = this.act;
    if (!act) return;
    if (act.ask) {
      this.answered = act;
      act.ask.run();
      this.answered = null;
      return;
    }
    this.play();
    this.show(null);
    for (const a of [act, act.first]) {
      if (!a) continue;
      if (a.item == null || a.reply !== undefined) this.takeBack(a, a.reply ?? null);
      else if (this.queue?.sending() === a.item) this.wanted.set(a.item, a);
      else this.queue?.discard(a.item);
    }
  };

  private takeBack(act: Act, reply: Reply | null) {
    for (const op of act.back(reply)) this.queue?.enqueue(op);
  }

  private play() {
    if (this.playTimer) clearTimeout(this.playTimer);
    this.playing = true;
    this.playTimer = setTimeout(() => {
      this.playing = false;
      this.listeners.forEach((l) => l());
    }, PLAY_MS);
  }

  /** The server has this write. */
  sent(item: number, reply: Reply | null) {
    for (const a of [this.act, this.act?.first]) if (a?.item === item) a.reply = reply;
    const act = this.wanted.get(item);
    if (!act) return;
    this.wanted.delete(item);
    this.takeBack(act, reply);
  }

  /** The server doesn't have it: refused, or it never got there. An Undo asked for meanwhile is then done by dropping it. */
  notSent(item: number, refused: boolean) {
    if (this.wanted.delete(item)) this.queue?.discard(item);
    else if (refused && this.act?.item === item) this.show(null);
  }
}

/** The answer to a log or a tick, as Undo needs it. */
export function readReply(json: unknown): Reply {
  const r = (json ?? {}) as { id?: number; watch_ids?: number[]; previous_state?: Before };
  return { ids: r.watch_ids ?? (r.id != null ? [r.id] : []), before: r.previous_state ?? null };
}

type Title = { kind: 'movie' | 'tv'; id: string; title?: string };

/** Puts a title on the watchlist where it was, or gives it the status it had. */
export function putBack(t: Title, before: Before): OutboxOp {
  const on = before.status === 'watchlist';
  return {
    kind: 'watchlist',
    method: 'PUT',
    path: on ? `/api/v1/me/watchlist/${t.kind}/${t.id}` : `/api/v1/me/titles/${t.kind}/${t.id}`,
    body: on ? (before.watchlist_position ? { watchlist_position: before.watchlist_position } : {}) : { status: before.status ?? '' },
    label: `Undo: ${t.title ?? 'title'}`,
    meta: { kind: t.kind, id: t.id, on },
  };
}

/**
 * Takes back a log or a tick: exactly the watches it stored, then the status
 * the title had if the watch moved it (the server takes a watched title off
 * the watchlist, and deleting the watch doesn't put it back).
 */
export function unwatch(t: Title, label: string) {
  return (reply: Reply | null): OutboxOp[] => {
    if (!reply) return [];
    const ops: OutboxOp[] = reply.ids.map((w) => ({
      kind: 'undo',
      method: 'DELETE',
      path: `/api/v1/me/watches/${w}`,
      label: `Undo: ${label}`,
      meta: { tmdb_kind: t.kind, tmdb_id: t.id },
    }));
    const { before } = reply;
    if (before && (before.status === 'watchlist' || before.status === 'watching')) ops.push(putBack(t, before));
    return ops;
  };
}

const AT_ONCE = 500;
/** Takes back a run of ticks in one request per 500. The tick before it puts the status back. */
export const unwatchRun = (t: Title, label: string) => (reply: Reply | null): OutboxOp[] =>
  Array.from({ length: Math.ceil((reply?.ids.length ?? 0) / AT_ONCE) }, (_, i) => ({
    kind: 'undo',
    method: 'DELETE',
    path: `/api/v1/me/shows/${t.id}/watched?watch_ids=${reply!.ids.slice(i * AT_ONCE, (i + 1) * AT_ONCE).join(',')}`,
    label: `Undo: ${label}`,
    meta: { tmdb_kind: t.kind, tmdb_id: t.id },
  }));

/** Takes back adding to the watchlist or taking off it. `before` is undefined when this phone doesn't know what the title was. */
export function unlist(t: Title, on: boolean, before: Before | null | undefined): OutboxOp {
  if (!on) return putBack(t, { status: 'watchlist', watchlist_position: before?.watchlist_position });
  if (before !== undefined && before?.status !== 'watchlist') return putBack(t, { status: before?.status });
  return { kind: 'watchlist', method: 'DELETE', path: `/api/v1/me/watchlist/${t.kind}/${t.id}`, label: `Undo: ${t.title ?? 'title'}`, meta: { kind: t.kind, id: t.id, on: false } };
}

export const undo = new Undo();
export const useUndoLine = () => useSyncExternalStore(undo.subscribe, undo.line);
/** True for a moment after Undo is pressed, so the row it brings back moves in. */
export const useUndoPlaying = () => useSyncExternalStore(undo.subscribe, undo.isPlaying);
