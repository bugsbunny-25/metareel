import Storage from 'expo-sqlite/kv-store';
import { useSyncExternalStore } from 'react';

import { type Filters, savedChoice, type Sort } from './watchlist-filter';

// The Movies tab's filters and order, kept on this phone. One value for the tab and the sheet over it.

type Choice = { filters: Filters; sort: Sort };
const KEY = 'tabs.movies.filters';

function read(): Choice {
  try {
    const saved = Storage.getItemSync(KEY);
    if (saved != null) return savedChoice(saved);
    // From before the filter sheet: a switch and a sort of their own.
    const sort = { latest: 'release', earliest: 'earliest' }[Storage.getItemSync('tabs.movies.sort') ?? ''] ?? 'added';
    return savedChoice(JSON.stringify({ sort, where: Storage.getItemSync('tabs.movies.onmine') === 'on' ? 'mine' : '' }));
  } catch {
    return savedChoice(null);
  }
}

let choice: Choice | null = null;
const listeners = new Set<() => void>();
const get = () => (choice ??= read());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export function setFilmChoice(next: Choice) {
  choice = next;
  try {
    Storage.setItemSync(KEY, JSON.stringify({ ...next.filters, sort: next.sort }));
  } catch {
    // Kept for this run only.
  }
  listeners.forEach((l) => l());
}

export const useFilmChoice = () => useSyncExternalStore(subscribe, get);
