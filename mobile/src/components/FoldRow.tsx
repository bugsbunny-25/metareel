import { type PropsWithChildren, useEffect, useState } from 'react';
import { View } from 'react-native';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';

import type { ListMotion } from '@/lib/list-changes';
import { CLOSE_MS, duration, easeInWorklet, easeOutWorklet, LEAVE_MS, useReduceMotion } from '@/lib/motion';

/**
 * A row inside a card that grows and shrinks with it: a leaving row slides
 * out and its space closes (P4), a new one opens its space first (P5). It
 * changes its own height, so the card and what is below follow along. For
 * long lists use MotionCell, which doesn't lay the list out on every frame.
 * Rows come from useListChanges with `fold`; `gap` is the card's own.
 */
export function FoldRow({ id, motion, gap = 0, children }: PropsWithChildren<{ id: string; motion: ListMotion; gap?: number }>) {
  const reduced = useReduceMotion();
  const gone = motion.leaving.has(id);
  const [fresh] = useState(() => motion.arrived.has(id));
  const height = useSharedValue(0);
  const open = useSharedValue(fresh ? 0 : 1);
  const seen = useSharedValue(fresh ? 0 : 1);
  useEffect(() => {
    if (!gone && !fresh) return;
    const never = ReduceMotion.Never;
    const to = gone ? 0 : 1;
    if (reduced) {
      // The words fade; the space is there, or gone, at once.
      if (!gone) open.set(1);
      seen.set(withTiming(to, { duration: duration.base, reduceMotion: never }));
      return;
    }
    const shift = withTiming(to, { duration: CLOSE_MS, easing: easeOutWorklet, reduceMotion: never });
    open.set(gone ? withDelay(LEAVE_MS, shift, never) : shift);
    const fade = withTiming(to, { duration: gone ? LEAVE_MS : 240, easing: gone ? easeInWorklet : easeOutWorklet, reduceMotion: never });
    seen.set(gone ? fade : withDelay(90, fade, never));
  }, [gone, fresh, reduced, open, seen]);
  const style = useAnimatedStyle(() => {
    const o = open.get();
    return {
      height: o === 1 ? 'auto' : height.get() * o,
      marginBottom: -gap * (1 - o),
      opacity: seen.get(),
      transform: [{ translateX: gone && !reduced ? 28 * (1 - seen.get()) : 0 }],
    };
  });
  // A row that has only ever stood still costs one plain view.
  if (!gone && !fresh) return <View onLayout={(e) => height.set(e.nativeEvent.layout.height)}>{children}</View>;
  // 'scroll' clips like 'hidden', but lets Yoga measure the row past the height it has so far.
  return (
    <Animated.View style={[{ overflow: 'scroll' }, style]} accessibilityElementsHidden={gone} importantForAccessibility={gone ? 'no-hide-descendants' : 'auto'}>
      <View onLayout={(e) => height.set(e.nativeEvent.layout.height)}>{children}</View>
    </Animated.View>
  );
}
