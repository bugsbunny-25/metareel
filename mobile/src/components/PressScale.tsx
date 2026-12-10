import { useState } from 'react';
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { duration, easeOut, useReduceMotion } from '@/lib/motion';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** The scale a pressed button shrinks to (the web's :active, 0.97). */
export const PRESSED_SCALE = 0.97;

/**
 * A Pressable that gives a little under the finger: it scales to 0.97 on press-in over
 * duration.fast (a CSS transition on the UI thread) and back on press-out; style gets
 * `pressed` for anything else (the dim the buttons already had). Under Reduce Motion it
 * doesn't scale (Reanimated's CSS transitions ignore the setting, so it is gated here).
 */
export function PressScale({
  style,
  onPressIn,
  onPressOut,
  ...rest
}: Omit<PressableProps, 'style'> & {
  style: (state: { pressed: boolean }) => StyleProp<ViewStyle>;
}) {
  const [pressed, setPressed] = useState(false);
  const reduced = useReduceMotion();
  return (
    <AnimatedPressable
      {...rest}
      onPressIn={(e) => {
        setPressed(true);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        setPressed(false);
        onPressOut?.(e);
      }}
      style={[
        style({ pressed }),
        reduced
          ? null
          : {
              transform: [{ scale: pressed ? PRESSED_SCALE : 1 }],
              transitionProperty: 'transform',
              transitionDuration: duration.fast,
              transitionTimingFunction: easeOut,
            },
      ]}
    />
  );
}
