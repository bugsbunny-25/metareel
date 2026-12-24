import { useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';

import { CLOSE_MS, LEAVE_MS } from './motion';

// The first thing on an empty page (docs/design/app-spec.html, M11): the message fades and the
// item opens its own space (P5). Only when the page was seen empty, for want of anything and not
// because of a filter, and only for a few rows: a first load or a whole import just shows.

/** A heading and a few rows. */
const FEW = 6;

type Phase = 'idle' | 'bare' | 'ready' | 'play';
export type ArrivalState = { scope: string; phase: Phase; arrived: ReadonlySet<string> };
const NONE: ReadonlySet<string> = new Set();
export const startArrival = (scope: string): ArrivalState => ({ scope, phase: 'idle', arrived: NONE });

/** The next state; the same object when nothing changed. bare: loaded, and there's nothing at all. */
export function arrivalStep(s: ArrivalState, { scope, keys, bare, focused }: { scope: string; keys: readonly string[]; bare: boolean; focused: boolean }): ArrivalState {
  if (s.scope !== scope) return arrivalStep(startArrival(scope), { scope, keys, bare, focused });
  if (!keys.length) {
    const phase = bare ? 'bare' : 'idle';
    return s.phase === phase ? s : { scope, phase, arrived: NONE };
  }
  // Added on another screen: it arrives when you're back to see it.
  if (s.phase !== 'bare' || !focused) return s;
  return keys.length > FEW ? startArrival(scope) : { scope, phase: 'ready', arrived: new Set(keys) };
}

/**
 * What to draw of a list that may just have got its first rows. `scope` names
 * the list (its segment), so switching to another one never plays.
 */
export function useFirstArrival<T extends { key: string }>(rows: readonly T[], bare: boolean, scope = '') {
  const focused = useIsFocused();
  const [s, setS] = useState(() => startArrival(scope));
  const next = arrivalStep(s, { scope, keys: rows.map((r) => r.key), bare, focused });
  if (next !== s) setS(next);
  const { phase } = next;
  useEffect(() => {
    if (phase !== 'ready' && phase !== 'play') return;
    // A task later, so the message has its exit before it goes.
    const t = setTimeout(() => setS((x) => (x.phase === 'ready' ? { ...x, phase: 'play' } : x.phase === 'play' ? startArrival(x.scope) : x)), phase === 'ready' ? 0 : LEAVE_MS + CLOSE_MS);
    return () => clearTimeout(t);
  }, [phase]);
  const waiting = rows.length > 0 && (phase === 'bare' || phase === 'ready');
  return {
    shown: waiting ? [] : rows,
    /** The page is still drawn as empty, though its first rows are in. */
    waiting,
    leaving: phase === 'ready',
    arrived: phase === 'play' ? next.arrived : NONE,
  };
}
