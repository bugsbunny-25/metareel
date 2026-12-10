import { useEffect } from 'react';

type Listener = () => void;

// One lightweight registry so tapping the active tab in the custom Android/rail
// TabsLayout scrolls its root list back to the top (iOS NativeTabs does this natively).
const listeners = new Map<string, Set<Listener>>();

/** Notify the active tab root to scroll to the top. */
export function emitTabScrollToTop(tab: string) {
  listeners.get(tab)?.forEach((fn) => fn());
}

/** Subscribe a callback to active-tab re-taps; returns an unsubscribe function. */
export function subscribeTabScrollToTop(tab: string, onScrollToTop: () => void) {
  let set = listeners.get(tab);
  if (!set) {
    set = new Set();
    listeners.set(tab, set);
  }
  set.add(onScrollToTop);
  return () => {
    set.delete(onScrollToTop);
    if (!set.size) listeners.delete(tab);
  };
}

/** Subscribe a tab root's scroll view to active-tab re-taps. */
export function useTabScrollToTop(tab: string | undefined, onScrollToTop: () => void) {
  useEffect(() => {
    if (!tab) return;
    return subscribeTabScrollToTop(tab, onScrollToTop);
  }, [tab, onScrollToTop]);
}
