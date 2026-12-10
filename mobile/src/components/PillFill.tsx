import { StyleSheet } from 'react-native';
import Animated from 'react-native-reanimated';

import { duration, easeOut, useReduceMotion } from '@/lib/motion';

/**
 * The fill behind a selected pill (a focused tab, a picked segment). Its
 * colour never changes, only its opacity: on Android, changing a rounded
 * view's backgroundColor after mount redraws it without the radius, as a
 * square. Put it first inside the pill.
 *
 * Selecting fades it in while it widens from the middle (opacity and scaleX
 * over duration.base); deselecting reverses it. Under Reduce Motion it just
 * appears (Reanimated's CSS transitions ignore the setting, so it is gated).
 */
export function PillFill({ on, color, radius }: { on: boolean; color: string; radius: number }) {
  const reduced = useReduceMotion();
  return (
    <Animated.View
      testID="pill-fill"
      style={[
        StyleSheet.absoluteFill,
        { pointerEvents: 'none', borderRadius: radius, backgroundColor: color, opacity: on ? 1 : 0, transform: [{ scaleX: on ? 1 : 0.6 }] },
        reduced ? null : { transitionProperty: ['opacity', 'transform'], transitionDuration: duration.base, transitionTimingFunction: easeOut },
      ]}
    />
  );
}
