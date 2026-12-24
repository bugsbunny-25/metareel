import { useSyncExternalStore } from 'react';

// Refused writes whose own row is on screen and offers Retry there. The
// floating line speaks only for the others.
const counts = new Map<number, number>();
const listeners = new Set<() => void>();
let snapshot: ReadonlySet<number> = new Set();

function changed() {
  snapshot = new Set(counts.keys());
  listeners.forEach((l) => l());
}

/** Says this write's row is on screen; returns the way to take that back. */
export function claimWrite(id: number): () => void {
  counts.set(id, (counts.get(id) ?? 0) + 1);
  changed();
  return () => {
    const n = (counts.get(id) ?? 1) - 1;
    if (n > 0) counts.set(id, n);
    else counts.delete(id);
    changed();
  };
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export const useClaimedWrites = () => useSyncExternalStore(subscribe, () => snapshot);
