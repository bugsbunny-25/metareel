import { useIsFocused } from 'expo-router';
import { useEffect, useRef, useState } from 'react';

import type { OutboxItem } from '@/offline';
import { useUndoPlaying } from '@/offline/undo';

import { CLOSE_MS, LEAVE_MS, useLinger } from './motion';
import { focusOrder, focusRow } from './row-focus';

// Follow-through for a list whose rows change when their own tick reaches the
// server (docs/design/follow-through.md, "Holds"). The refetched list lands at
// once; a ticked row keeps its old look a moment longer, so the tick isn't cut
// off, and a finished one says so before it leaves. Other rows never wait.

export type FollowRules<T> = {
  key: (row: T) => string;
  /** The row a queued or refused write belongs to, if any. */
  writeKey: (item: OutboxItem) => string | null;
  /** Whether a row still belongs in the list (a show with nothing left doesn't). */
  stays: (row: T) => boolean;
  /** Whether two versions of a row offer the same thing to tick. */
  same: (a: T, b: T) => boolean;
  /** How long the tick shows, and how long a finished row then says so. */
  hold: number;
  done: number;
};

export type Phase = 'saved' | 'done';
type Hold<T> = { row: T; phase: Phase; since: number; leaves: boolean; write: OutboxItem };

export type FollowState<T> = {
  rows: readonly T[];
  items: readonly OutboxItem[];
  /** What to draw: rows, with held ones as they were. */
  shown: readonly T[];
  /** Writes whose result isn't in `rows` yet, by row. */
  ticked: ReadonlyMap<string, OutboxItem>;
  /** The write each row last held for, by when it was made, so one is followed once. */
  handled: ReadonlyMap<string, number>;
  holds: ReadonlyMap<string, Hold<T>>;
};

export const startFollow = <T>(rows: readonly T[]): FollowState<T> => ({ rows, items: [], shown: rows, ticked: new Map(), handled: new Map(), holds: new Map() });

const sameList = <T>(a: readonly T[], b: readonly T[]) => a === b || (a.length === b.length && a.every((x, i) => x === b[i]));

/** Rows in the order they were in while something is held, so nothing moves under a tick. */
function arrange<T>(rules: FollowRules<T>, before: readonly T[], rows: readonly T[], holds: ReadonlyMap<string, Hold<T>>): readonly T[] {
  if (!holds.size) return rows;
  const now = new Map(rows.map((r) => [rules.key(r), r]));
  const out: T[] = [];
  const seen = new Set<string>();
  for (const old of before) {
    const k = rules.key(old);
    const row = holds.get(k)?.row ?? now.get(k);
    seen.add(k);
    if (row) out.push(row);
  }
  return [...out, ...rows.filter((r) => !seen.has(rules.key(r)))];
}

/** The next state for a new list or a changed queue; the same object when nothing changed. */
export function followStep<T>(s: FollowState<T>, rules: FollowRules<T>, rows: readonly T[], items: readonly OutboxItem[]): FollowState<T> {
  const moved = !sameList(s.rows, rows);
  if (!moved && s.items === items) return s;
  const queued = new Map<string, OutboxItem>();
  const refused = new Set<string>();
  for (const i of items) {
    const k = rules.writeKey(i);
    if (k == null) continue;
    if (i.status === 'pending') queued.set(k, i);
    else refused.add(k);
  }
  const ticked = new Map(s.ticked);
  for (const k of refused) if (!queued.has(k)) ticked.delete(k);
  for (const [k, i] of queued) if (s.handled.get(k) !== i.createdAt) ticked.set(k, i);
  if (!moved) return { ...s, items, ticked };

  const holds = new Map(s.holds);
  const handled = new Map(s.handled);
  const old = new Map(s.shown.map((r) => [rules.key(r), r]));
  const now = new Map(rows.map((r) => [rules.key(r), r]));
  for (const [k, h] of holds) {
    const is = now.get(k);
    const leaves = !is || !rules.stays(is);
    if (h.phase === 'saved' && h.leaves !== leaves) holds.set(k, { ...h, leaves });
  }
  for (const [k, write] of ticked) {
    const was = old.get(k);
    const is = now.get(k);
    const leaves = !is || !rules.stays(is);
    if (was && rules.stays(was) && (leaves || !rules.same(was, is))) {
      if (!holds.has(k)) holds.set(k, { row: was, phase: 'saved', since: write.createdAt, leaves, write });
      handled.set(k, write.createdAt);
      ticked.delete(k);
    } else if (!queued.has(k)) {
      ticked.delete(k);
    }
  }
  return { rows, items, ticked, handled, holds, shown: arrange(rules, s.shown, rows, holds) };
}

/** Ends a row's current phase: a finished row goes on to say so, anything else shows its new self (or leaves). */
export function followRelease<T>(s: FollowState<T>, rules: FollowRules<T>, key: string, phase: Phase, now: number): FollowState<T> {
  const h = s.holds.get(key);
  if (!h || h.phase !== phase) return s;
  const holds = new Map(s.holds);
  if (phase === 'saved' && h.leaves && rules.done > 0) holds.set(key, { ...h, phase: 'done', since: now });
  else holds.delete(key);
  return { ...s, holds, shown: arrange(rules, s.shown, s.rows, holds) };
}

export type Follow<T> = {
  shown: readonly T[];
  /** 'saved': its tick is in and holding; 'done': nothing left, about to leave. */
  phase: (key: string) => Phase | undefined;
  /** The write a held row holds for (it has left the queue). */
  write: (key: string) => OutboxItem | undefined;
  /** Rows on their way out: they slide away when removed. */
  leaving: ReadonlySet<string>;
  /** Rows may slide to a new place now. Only then: sorting and filtering don't move. */
  moving: boolean;
};

/** A value that waits while another screen covers this one, so its change is seen when it's back. */
export function useWhileFocused<T>(value: T): T {
  const focused = useIsFocused();
  const [held, setHeld] = useState(value);
  if (focused && held !== value) setHeld(value);
  return focused ? value : held;
}

/**
 * Follows a list's ticks. Changes that land while another screen covers this
 * one (a log sheet, an episode's page) wait, and play when it is back.
 */
export function useFollow<T>(rows: readonly T[], items: readonly OutboxItem[], rules: FollowRules<T>): Follow<T> {
  const focused = useIsFocused();
  const [s, setS] = useState(() => followStep(startFollow(rows), rules, rows, items));
  const next = followStep(s, rules, focused ? rows : s.rows, items);
  if (next !== s) setS(next);

  const seenFrom = useRef(0);
  useEffect(() => {
    if (focused) seenFrom.current = Date.now();
  }, [focused]);

  const { holds, shown } = next;
  useEffect(() => {
    if (!focused) return;
    const timers = [...holds].map(([key, h]) =>
      setTimeout(
        () => {
          if (h.leaves && (h.phase === 'done' || !rules.done)) {
            const order = focusOrder(shown.map(rules.key), key);
            setTimeout(() => void focusRow(order), LEAVE_MS + CLOSE_MS);
          }
          setS((x) => followRelease(x, rules, key, h.phase, Date.now()));
        },
        Math.max(0, Math.max(h.since, seenFrom.current) + (h.phase === 'done' ? rules.done : rules.hold) - Date.now()),
      ),
    );
    return () => timers.forEach(clearTimeout);
  }, [holds, shown, rules, focused]);

  const undoing = useUndoPlaying();
  const moving = useLinger(holds.size > 0 || undoing, LEAVE_MS + CLOSE_MS);
  return {
    shown,
    phase: (key) => holds.get(key)?.phase,
    write: (key) => holds.get(key)?.write,
    leaving: new Set([...holds].filter(([, h]) => h.leaves).map(([k]) => k)),
    moving,
  };
}
