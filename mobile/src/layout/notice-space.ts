import { useSyncExternalStore } from 'react';

// The height of the floating notice while it shows, so lists can be scrolled
// clear of it. It only lengthens the end of a list; nothing in view moves.
let height = 0;
const listeners = new Set<() => void>();

export function setNoticeSpace(h: number) {
  if (h === height) return;
  height = h;
  listeners.forEach((l) => l());
}

export const useNoticeSpace = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => height,
  );
