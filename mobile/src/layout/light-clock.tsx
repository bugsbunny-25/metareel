import { StatusBar } from 'expo-status-bar';
import { useEffect, useSyncExternalStore } from 'react';

// How many pages want a white clock now. Two can, while one slides over the other.
let wanted = 0;
const listeners = new Set<() => void>();
const change = (by: number) => {
  wanted += by;
  listeners.forEach((l) => l());
};

/** Makes the clock white while it is mounted. For a page whose artwork is behind it. */
export function LightClock() {
  useEffect(() => {
    change(1);
    return () => change(-1);
  }, []);
  return <StatusBar style="light" animated />;
}

/**
 * The clock's colour, for the root stack's screens. On iOS the system asks the
 * front screen of that stack: it doesn't look inside the tabs, and it ignores
 * StatusBar (expo/expo#55664). Android needs only StatusBar.
 */
export function useClockOptions(scheme: 'light' | 'dark') {
  const light = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => wanted > 0,
  );
  if (process.env.EXPO_OS !== 'ios') return {};
  return { statusBarStyle: light || scheme === 'dark' ? ('light' as const) : ('dark' as const) };
}
