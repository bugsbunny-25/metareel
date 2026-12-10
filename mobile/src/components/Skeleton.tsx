import type { ReactNode } from 'react';
import { type DimensionValue, View, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { SKELETON_DELAY, easeOut, useDelayed, useReduceMotion } from '@/lib/motion';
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
