import { useState } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { duration, easeOutWorklet } from '@/lib/motion';

import { Text } from './Text';

/**
 * A long text cut to a few lines, with More and Less (P8). It opens downward
 * and what is below slides with it. Under Reduce Motion it just opens.
 */
export function MoreText({ text, lines, hint }: { text: string; lines: number; hint: string }) {
  const [open, setOpen] = useState(false);
  // The whole text stays while it closes, so the lines don't vanish before the space does.
  const [whole, setWhole] = useState(false);
  const height = useSharedValue(-1); // -1: as tall as the text
  const short = useSharedValue(0);
  const full = useSharedValue(0);
  const style = useAnimatedStyle(() => ({ height: height.get() < 0 ? 'auto' : height.get() }));

  function toggle() {
    if (!open) {
      height.set(short.get());
      setWhole(true);
    } else {
      if (height.get() < 0) height.set(full.get());
      // It keeps the short height until the text is cut again (laidOut), or it would flash open.
      height.set(withTiming(short.get(), { duration: duration.base, easing: easeOutWorklet }, (done) => {
        if (done) scheduleOnRN(setWhole, false);
      }));
    }
    setOpen(!open);
  }
  function laidOut(h: number) {
    if (!whole) {
      short.set(h);
      height.set(-1);
      return;
    }
    full.set(h);
    if (open && height.get() >= 0) {
      height.set(withTiming(h, { duration: duration.base, easing: easeOutWorklet }, (done) => {
        if (done) height.set(-1);
      }));
    }
  }

  return (
    <Pressable onPress={toggle} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityHint={hint}>
      {/* 'scroll' clips like 'hidden', but lets Yoga measure the text past this height; with 'hidden' it is cut to it. */}
      <Animated.View style={[{ overflow: 'scroll' }, style]}>
        <View onLayout={(e) => laidOut(e.nativeEvent.layout.height)}>
          <Text numberOfLines={whole ? undefined : lines}>{text}</Text>
        </View>
      </Animated.View>
      <Text variant="caption" style={{ marginTop: 4 }}>
        {open ? 'Less' : 'More'}
      </Text>
    </Pressable>
  );
}
