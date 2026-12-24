import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { duration, easeOut, useReduceMotion } from '@/lib/motion';
import { useTheme } from '@/theme';

export function ProgressBar({ percent, height = 4, label }: { percent: number; height?: number; /** What is read out, when it isn't how much you've watched. */ label?: string }) {
  const { colors } = useTheme();
  const reduced = useReduceMotion();
  const p = Math.max(0, Math.min(100, percent));
  return (
    <View style={[styles.bar, { height, borderRadius: height / 2, borderCurve: 'continuous', backgroundColor: colors.bgElevated }]} accessible accessibilityLabel={label ?? `${Math.round(p)}% watched`}>
      <Animated.View
        style={[
          styles.barFill,
          { width: `${p}%`, borderRadius: height / 2, borderCurve: 'continuous', backgroundColor: p >= 100 ? colors.deltaUp : colors.accentYours },
          reduced ? null : { transitionProperty: 'width', transitionDuration: duration.slow, transitionTimingFunction: easeOut },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { overflow: 'hidden', position: 'relative' },
  barFill: { position: 'absolute', left: 0, top: 0, bottom: 0 },
});
