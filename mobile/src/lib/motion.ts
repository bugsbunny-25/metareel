import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { cubicBezier } from 'react-native-reanimated';

import { tokens } from '@/theme/tokens';

/** Token durations in ms (generated from the web's --dur-*): fast for presses, base for fades, slow for fills. */
export const duration = tokens.duration;

/** The web's --ease-out, for Reanimated CSS transitions and animations. */
export const easeOut = cubicBezier(...tokens.easing.out);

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

/**
 * The system's Reduce Motion setting, following changes while the app runs
 * (Reanimated's useReducedMotion reads it once, at start). Reanimated's CSS
 * animations and transitions ignore the setting in 4.7.1, so gate them on this.
 */
export function useReduceMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let live = true;
    AccessibilityInfo.isReduceMotionEnabled().then((on) => live && setReduced(on), () => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  return reduced;
}
