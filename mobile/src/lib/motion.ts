import { useEffect, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo } from 'react-native';
import { cubicBezier, Easing, LinearTransition, SharedTransition } from 'react-native-reanimated';

import { tokens } from '@/theme/tokens';

/** Token durations in ms (generated from the web's --dur-*): fast for presses, base for fades, slow for fills. */
export const duration = tokens.duration;

/** The web's --ease-out, for Reanimated CSS transitions and animations. */
export const easeOut = cubicBezier(...tokens.easing.out);

/** The web's --ease-out, for Reanimated worklet / layout animations. */
export const easeOutWorklet = Easing.bezier(...tokens.easing.out);

/** Shared layout reflow transition (follows the system's Reduce Motion setting). */
export const layoutTransition = LinearTransition.duration(duration.base).easing(easeOutWorklet);

/** A poster moving between a list and its title page (follows the system's Reduce Motion setting). */
export const posterTransition = SharedTransition.duration(duration.slow).easing(easeOutWorklet);

/** How long a write may run before its button swaps the label for a spinner. */
export const BUSY_DELAY = 200;
/** How long a read may run before its skeleton appears: quicker reads show nothing extra. */
export const SKELETON_DELAY = 250;

/**
 * True once `active` has stayed true for `ms`; false again as soon as it
 * ends. For "show a spinner (or skeleton) only if it's slow".
 */
export function useDelayed(active: boolean, ms: number): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) return;
    const t = setTimeout(() => setShown(true), ms);
    return () => {
      clearTimeout(t);
      setShown(false);
    };
  }, [active, ms]);
  return active && shown;
}

// One shared native subscription across all Skeleton / PressScale / PillFill / Progress mounts.
// Subscribes lazily when the first consumer mounts and cleans up when the last unmounts.
let reducedValue = false;
const reduceListeners = new Set<() => void>();
let reduceSub: { remove: () => void } | null = null;
let reduceGen = 0;

function setReduced(on: boolean) {
  if (reducedValue === on) return;
  reducedValue = on;
  reduceListeners.forEach((fn) => fn());
}

function subscribeReduceMotion(onStoreChange: () => void) {
  reduceListeners.add(onStoreChange);
  if (!reduceSub) {
    const gen = ++reduceGen;
    AccessibilityInfo.isReduceMotionEnabled().then((on) => {
      if (gen === reduceGen) setReduced(on);
    }, () => undefined);
    reduceSub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
  }
  return () => {
    reduceListeners.delete(onStoreChange);
    if (!reduceListeners.size && reduceSub) {
      reduceGen++;
      reduceSub.remove();
      reduceSub = null;
      reducedValue = false;
    }
  };
}

const getReduceMotion = () => reducedValue;

/**
 * The system's Reduce Motion setting, following changes while the app runs
 * (Reanimated's useReducedMotion reads it once, at start). Reanimated's CSS
 * animations and transitions still ignore the setting in 4.8.1, so gate them on this.
 */
export function useReduceMotion(): boolean {
  return useSyncExternalStore(subscribeReduceMotion, getReduceMotion, getReduceMotion);
}
