import { type PropsWithChildren, type ReactNode, useEffect } from 'react';
import { type DimensionValue, StyleSheet, View, type ViewStyle } from 'react-native';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { duration, easeOut, SKELETON_DELAY, useDelayed, useLinger, useReduceMotion } from '@/lib/motion';
import { useTheme } from '@/theme';

// A slow breath, not a shimmer: the Screening Room stays quiet.
const pulse = { from: { opacity: 1 }, to: { opacity: 0.55 } };

/**
 * A grey block standing in for content that is loading. It holds its size
 * from the first frame (so nothing moves when it appears or when the content
 * replaces it) but stays empty until the read has taken SKELETON_DELAY.
 * Under Reduce Motion it doesn't pulse. Hidden from screen readers: wrap
 * a group in SkeletonGroup, which announces "Loading" once.
 */
export function Skeleton({ width, height, radius = 8, style }: { width: DimensionValue; height: number; radius?: number; style?: ViewStyle }) {
  const { colors } = useTheme();
  const shown = useDelayed(true, SKELETON_DELAY);
  const reduced = useReduceMotion();
  const box = { width, height, borderRadius: radius, borderCurve: 'continuous' as const };
  if (!shown) return <View testID="skeleton-pending" style={[box, style]} />;
  return (
    <Animated.View
      testID="skeleton"
      style={[
        box,
        { backgroundColor: colors.bgElevated },
        reduced
          ? null
          : {
              animationName: pulse,
              animationDuration: 900,
              animationIterationCount: 'infinite',
              animationDirection: 'alternate',
              animationTimingFunction: easeOut,
            },
        style,
      ]}
    />
  );
}

/**
 * P8: a skeleton, then what it stood in for. If it was slow enough to be
 * seen, the two cross-fade; otherwise the content is just there.
 */
export function Settle({ loading, skeleton, style, children }: PropsWithChildren<{ loading: boolean; skeleton: ReactNode; style?: ViewStyle }>) {
  const seen = useDelayed(loading, SKELETON_DELAY);
  const fading = useLinger(seen, duration.base);
  const over = !loading && fading;
  const p = useSharedValue(0);
  useEffect(() => {
    // A fade is also what Reduce Motion asks for, so it always runs.
    p.set(over ? withTiming(1, { duration: duration.base, reduceMotion: ReduceMotion.Never }) : 0);
  }, [over, p]);
  const out = useAnimatedStyle(() => ({ opacity: 1 - p.get() }));
  const into = useAnimatedStyle(() => ({ opacity: p.get() }));
  return (
    <View>
      {loading || fading ? (
        <Animated.View key="skeleton" style={over ? [styles.over, out] : undefined} accessibilityElementsHidden={over} importantForAccessibility={over ? 'no-hide-descendants' : 'auto'}>
          {skeleton}
        </Animated.View>
      ) : null}
      {loading ? null : (
        <Animated.View key="content" style={[style, over ? into : null]}>
          {children}
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({ over: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1, pointerEvents: 'none' } });

/** A loading region: busy for assistive tech, its skeletons hidden from the reading order. */
export function SkeletonGroup({ children, style, testID }: { children: ReactNode; style?: ViewStyle; testID?: string }) {
  return (
    <View testID={testID} accessible accessibilityLabel="Loading" accessibilityState={{ busy: true }}>
      <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={style}>
        {children}
      </View>
    </View>
  );
}
