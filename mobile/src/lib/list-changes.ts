import { useEffect, useState } from 'react';

import { CLOSE_MS, LEAVE_MS } from './motion';

// Rows that come and go one at a time (docs/design/follow-through.md, P4 and
// P5), for lists with no ticks to follow (useFollow is for those). A deleted
// row leaves, a new one opens its own space. The first load, another page
// and a refetch that changes a lot just show.

/** More changed rows than this is a different list, not something you just did. */
const FEW = 4;

export type ListMotion = {
  /** Rows on their way out, by key. */
  leaving: ReadonlySet<string>;
  /** Rows that have just come in. */
  arrived: ReadonlySet<string>;
  /** Rows may slide to a new place now. */
  moving: boolean;
};

export type ListRules<T> = {
  key: (row: T) => string;
  /** Whether two versions of a row show the same (by default: are the same object). */
  same?: (a: T, b: T) => boolean;
  /** Rows added after all the others are new ones too, not another page. */
  tail?: boolean;
  /** The rows are FoldRows: a leaving one stays until its space has closed. */
  fold?: boolean;
};

export type ListState<T> = {
  rows: readonly T[];
  shown: readonly T[];
  /** ready: the cells know what will move, the new rows come next; play: they're moving. */
  phase: 'still' | 'ready' | 'play';
  leaving: ReadonlySet<string>;
  arrived: ReadonlySet<string>;
};

const NONE: ReadonlySet<string> = new Set();
export const stillList = <T>(rows: readonly T[]): ListState<T> => ({ rows, shown: rows, phase: 'still', leaving: NONE, arrived: NONE });

/** The next state for a new list; the same object when nothing changed. */
export function listStep<T>(s: ListState<T>, { key, same = Object.is, tail }: ListRules<T>, rows: readonly T[]): ListState<T> {
  if (s.rows === rows || (s.rows.length === rows.length && s.rows.every((r, i) => key(r) === key(rows[i]) && same(r, rows[i])))) return s;
  const now = new Set(rows.map(key));
  const old = new Set(s.shown.map(key));
  const leaving = new Set([...old].filter((k) => !now.has(k)));
  const last = rows.findLastIndex((r) => old.has(key(r)));
  const arrived = new Set(rows.filter((r, i) => !old.has(key(r)) && (tail || i < last)).map(key));
  if (!leaving.size && !arrived.size) return s.phase === 'play' ? { ...s, rows, shown: rows } : stillList(rows);
  if (last < 0 || leaving.size + arrived.size > FEW) return stillList(rows);
  return { rows, shown: s.shown, phase: 'ready', leaving, arrived };
}

/** What to draw, and how its cells may move. Rows made anew on each render need `same`. */
export function useListChanges<T>(rows: readonly T[], rules: ListRules<T>): { shown: readonly T[]; motion: ListMotion } {
  const [s, setS] = useState(() => stillList(rows));
  const next = listStep(s, rules, rows);
  if (next !== s) setS(next);
  const { phase, leaving } = next;
  const wait = phase === 'ready' ? (rules.fold && leaving.size ? LEAVE_MS + CLOSE_MS : 0) : LEAVE_MS + CLOSE_MS + 50;
  useEffect(() => {
    if (phase === 'still') return;
    // A task later, so the cells have their exit and layout animations before the rows change.
    const t = setTimeout(
      () => setS((x) => (x.phase === 'ready' ? { ...x, shown: x.rows, phase: 'play' } : x.phase === 'play' ? stillList(x.rows) : x)),
      wait,
    );
    return () => clearTimeout(t);
  }, [phase, leaving, wait]);
  return { shown: next.shown, motion: { leaving, arrived: next.arrived, moving: phase !== 'still' } };
}
