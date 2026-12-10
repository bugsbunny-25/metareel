import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { useReduceMotion } from '@/lib/motion';
import { onArtwork } from '@/theme';

// A quiet breath on the barcode viewfinder: pauses during lookup and under Reduce Motion.
const pulse = {
  from: { opacity: 0.95, transform: [{ scale: 1 }] },
  to: { opacity: 0.38, transform: [{ scale: 0.975 }] },
};

/** Viewfinder reticle over the disc barcode camera. */
export function ScanReticle({ paused = false }: { paused?: boolean }) {
  const reduced = useReduceMotion();
  const animate = !reduced && !paused;

  return (
    <Animated.View
      testID="scan-reticle"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.target,
        {
          pointerEvents: 'none',
          borderColor: onArtwork,
          opacity: paused ? 0.35 : 0.85,
        },
        animate
          ? {
              animationName: pulse,
              animationDuration: 1200,
              animationIterationCount: 'infinite',
              animationDirection: 'alternate',
              animationTimingFunction: 'ease-in-out',
            }
          : null,
      ]}
    >
      <View style={[styles.guide, { backgroundColor: onArtwork }]} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  target: {
    position: 'absolute',
    left: '12%',
    right: '12%',
    top: '38%',
    height: '24%',
    borderWidth: 2,
    borderRadius: 10,
    borderCurve: 'continuous',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  guide: {
    height: 1.5,
    borderRadius: 1,
    opacity: 0.4,
  },
});
