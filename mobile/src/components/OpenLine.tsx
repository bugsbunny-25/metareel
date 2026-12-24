import { type PropsWithChildren, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { duration, easeOutWorklet, useLinger, useReduceMotion } from '@/lib/motion';
import { useTheme } from '@/theme';

import { Icon } from './Icon';
import { Text } from './Text';

/**
 * A line that opens its panel under itself and closes it again. The panel is
 * only built while it's open. Under Reduce Motion its space is there at once
 * and the content fades.
 */
export function OpenLine({ title, open, onToggle, children }: PropsWithChildren<{ title: string; open: boolean; onToggle: () => void }>) {
  const { colors } = useTheme();
  const reduced = useReduceMotion();
  const built = useLinger(open, duration.base);
  const p = useSharedValue(open ? 1 : 0);
  // Not known until the panel is laid out: opening waits for it, or it would jump.
  const height = useSharedValue(0);
  const [measured, setMeasured] = useState(false);
  if (!built && measured) setMeasured(false);
  useEffect(() => {
    if (open && !measured) return;
    p.set(withTiming(open ? 1 : 0, { duration: duration.base, easing: easeOutWorklet, reduceMotion: ReduceMotion.Never }));
  }, [open, measured, p]);
  const panel = useAnimatedStyle(() => {
    const o = p.get();
    // Open, it takes its content's own height, so a chart that changes inside it fits.
    return { opacity: o, height: o === 1 || reduced ? 'auto' : height.get() * o };
  });
  const turn = useAnimatedStyle(() => ({ transform: [{ rotate: `${p.get() * 90}deg` }] }));
  return (
    <View style={[styles.item, { borderBottomColor: colors.borderSubtle }]}>
      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={({ pressed }) => [styles.line, { opacity: pressed ? 0.7 : 1 }]}
      >
        <Text variant="label" style={styles.title}>
          {title}
        </Text>
        <Animated.View style={turn}>
          <Icon name="chevron" size={20} color={colors.textMuted} />
        </Animated.View>
      </Pressable>
      {built ? (
        // 'scroll' clips like 'hidden', but lets Yoga measure the panel past the height it has so far.
        <Animated.View style={[{ overflow: 'scroll' }, panel]} accessibilityElementsHidden={!open} importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}>
          <View
            style={styles.panel}
            onLayout={(e) => {
              height.set(e.nativeEvent.layout.height);
              setMeasured(true);
            }}
          >
            {children}
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  item: { borderBottomWidth: StyleSheet.hairlineWidth },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 8 },
  title: { flex: 1, fontSize: 16, lineHeight: 22 },
  panel: { gap: 12, paddingTop: 4, paddingBottom: 20 },
});
