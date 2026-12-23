import { useEffect, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo } from 'react-native';
import { cubicBezier, Easing, FadeIn, FadeOut, Keyframe, LinearTransition, ReduceMotion, SharedTransition } from 'react-native-reanimated';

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

/** The web's --ease-in, for things that leave. */
export const easeInWorklet = Easing.bezier(...tokens.easing.in);

// Follow-through (docs/design/follow-through.md): the timings of each pattern, in ms.

/** P1: a tick or bookmark draws itself. */
export const DRAW_MS = 260;
/** P3: old text rolls out, new text rolls in, by this many points. */
export const ROLL_OUT_MS = 200;
export const ROLL_LINE = 18;
export const ROLL_NUMBER = 9;
/** P4: a finished row leaves, then the gap closes. */
export const LEAVE_MS = 170;
export const CLOSE_MS = duration.slow;
/** Holds: a drawn tick isn't cut off by a fast reply; a logged film's stars and "All caught up" can be read. */
export const HOLD_TICK_MS = 280;
export const HOLD_FILM_MS = 700;
export const HOLD_DONE_MS = 650;

/** P4, P5: rows sliding to where they now belong. */
export const reflow = LinearTransition.duration(CLOSE_MS).easing(easeOutWorklet);
/** P4: the same, once the finished row is out of the way. */
export const reflowAfterLeave = LinearTransition.duration(CLOSE_MS).delay(LEAVE_MS).easing(easeOutWorklet);

const plainIn = FadeIn.duration(duration.base).reduceMotion(ReduceMotion.Never);
const plainOut = FadeOut.duration(duration.base).reduceMotion(ReduceMotion.Never);

const slideAway = new Keyframe({
  0: { opacity: 1, transform: [{ translateX: 0 }] },
  100: { opacity: 0, transform: [{ translateX: 28 }], easing: easeInWorklet },
}).duration(LEAVE_MS);
/** P4: a finished row leaving (a plain fade under Reduce Motion). */
export const leaving = (reduced: boolean) => (reduced ? plainOut : slideAway);

const openIn = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.96 }] },
  100: { opacity: 1, transform: [{ scale: 1 }], easing: easeOutWorklet },
})
  .duration(240)
  .delay(90);
/** P8: content that replaces other content (a plain fade, so also under Reduce Motion). */
export const fadeIn = plainIn;
export const fadeOut = plainOut;

/** P5: a new item, fading in once its neighbours have started to make room. */
export const arriving = (reduced: boolean) => (reduced ? plainIn : openIn);

const rollKeyframe = (from: number, to: number, ms: number) =>
  new Keyframe({
    0: { opacity: from ? 0 : 1, transform: [{ translateY: from }] },
    100: { opacity: to ? 0 : 1, transform: [{ translateY: to }], easing: easeOutWorklet },
  }).duration(ms);
/** P3: new text coming in, from below going forward and from above going back. */
export const rollingIn = (by: number, back: boolean, reduced: boolean) => (reduced ? plainIn : rollKeyframe(back ? -by : by, 0, duration.slow));

/** True while `active`, and for `ms` after it ends. */
export function useLinger(active: boolean, ms: number): boolean {
  const [on, setOn] = useState(active);
  if (active && !on) setOn(true);
  useEffect(() => {
    if (active || !on) return;
    const t = setTimeout(() => setOn(false), ms);
    return () => clearTimeout(t);
  }, [active, on, ms]);
  return active || on;
}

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
