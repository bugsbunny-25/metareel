import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { duration, easeOut, useReduceMotion } from '@/lib/motion';
import { onArtwork } from '@/theme';

// A quiet breath on the barcode viewfinder: pauses during lookup and under Reduce Motion.
const pulse = {
  from: { opacity: 0.95, transform: [{ scale: 1 }] },
  to: { opacity: 0.38, transform: [{ scale: 0.975 }] },
};

/** A rectangle in points, in the camera view. */
export type Box = { x: number; y: number; width: number; height: number };

/** Where the reticle goes once a code is read: around it, never a sliver. */
export function around(code: Box, view: { width: number; height: number }): Box {
  const width = Math.min(view.width - 16, Math.max(120, code.width + 24));
  const height = Math.min(view.height - 16, Math.max(48, code.height + 24));
  const within = (at: number, size: number, max: number) => Math.min(max - size - 8, Math.max(8, at));
  return {
    x: within(code.x + code.width / 2 - width / 2, width, view.width),
    y: within(code.y + code.height / 2 - height / 2, height, view.height),
    width,
    height,
  };
}

/**
 * Viewfinder reticle over the disc barcode camera. Once a code is read it
 * stops breathing and settles: on the code, when the camera says where it is
 * (`code`, in a view of size `view`), else where it stands.
 */
export function ScanReticle({ paused = false, settled = false, code, view }: { paused?: boolean; settled?: boolean; code?: Box | null; view?: { width: number; height: number } | null }) {
  const reduced = useReduceMotion();
  const animate = !reduced && !paused && !settled;
  // In points once the view is measured, so it can slide from here to the code.
  const rest = view ? { x: view.width * 0.12, y: view.height * 0.38, width: view.width * 0.76, height: view.height * 0.24 } : null;
  const at = settled && view && code && code.width > 0 && code.height > 0 ? around(code, view) : rest;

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
          opacity: settled ? 1 : paused ? 0.35 : 0.85,
        },
        at ? { left: at.x, top: at.y, width: at.width, height: at.height, right: undefined } : null,
        settled && !reduced ? { transitionProperty: ['left', 'top', 'width', 'height', 'opacity'], transitionDuration: duration.base, transitionTimingFunction: easeOut } : null,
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
