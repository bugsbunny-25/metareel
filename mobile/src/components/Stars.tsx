import { GestureExclusion } from 'gesture-exclusion';
import { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { selectionHaptic } from '@/lib/haptics';
import { useTheme } from '@/theme';

const STAR = 'M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.5l1.2-6.5L2.5 9.4l6.6-.9z';
const STAR_GAP = 6;

/** Map a local horizontal position inside the 5-star row to a 1..10 half-star value (or null past the left edge). */
export function starAtX(x: number, size: number, gap = STAR_GAP): number | null {
  'worklet';
  if (x < -size * 0.25) return null;
  if (x <= 0) return 1;
  const step = size + gap;
  const maxX = 5 * size + 4 * gap;
  if (x >= maxX) return 10;
  const index = Math.min(4, Math.floor(x / step));
  const inSlot = x - index * step;
  return inSlot < size / 2 ? index * 2 + 1 : index * 2 + 2;
}

/**
 * Five stars, Letterboxd style: the value is 1..10 half-stars. Tap the left
 * half of a star for a half; tap the current value again to clear; or drag
 * horizontally across the row to scrub half-stars with a tick on each step.
 */
export function Stars({ value, onChange, size = 36 }: { value: number | null; onChange?: (v: number | null) => void; size?: number }) {
  const { colors } = useTheme();
  // Mirror prop into a shared value so onBegin seeds lastScrub without firing a spurious haptic on the current value.
  const current = useSharedValue<number | null>(value);
  const lastScrub = useSharedValue<number | null>(value);
  useEffect(() => {
    current.set(value);
  }, [value, current]);

  function commitScrub(next: number | null) {
    selectionHaptic();
    onChange?.(next);
  }

  const pan = usePanGesture({
    enabled: !!onChange,
    // Horizontal drag activates scrubbing while vertical drags fail immediately so ScrollViews scroll smoothly.
    activeOffsetX: [-6, 6],
    failOffsetY: [-14, 14],
    hitSlop: { top: 8, bottom: 8, left: 16, right: 16 },
    onBegin: () => {
      'worklet';
      lastScrub.set(current.get());
    },
    onActivate: (e) => {
      'worklet';
      const next = starAtX(e.x, size, STAR_GAP);
      if (next !== lastScrub.get()) {
        lastScrub.set(next);
        scheduleOnRN(commitScrub, next);
      }
    },
    onUpdate: (e) => {
      'worklet';
      const next = starAtX(e.x, size, STAR_GAP);
      if (next !== lastScrub.get()) {
        lastScrub.set(next);
        scheduleOnRN(commitScrub, next);
      }
    },
    onFinalize: () => {
      'worklet';
      lastScrub.set(current.get());
    },
  });

  const row = (
    <View
      style={styles.row}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Rating"
      accessibilityValue={{ text: value ? `${value / 2} of 5 stars` : 'not rated' }}
      accessibilityActions={onChange ? [{ name: 'increment' }, { name: 'decrement' }] : undefined}
      onAccessibilityAction={(e) => {
        if (!onChange) return;
        const v = value ?? 0;
        onChange(e.nativeEvent.actionName === 'increment' ? Math.min(10, v + 1) : v - 1 > 0 ? v - 1 : null);
      }}
    >
      {[1, 2, 3, 4, 5].map((i) => {
        const fill = value == null ? 0 : value >= i * 2 ? 1 : value === i * 2 - 1 ? 0.5 : 0;
        return (
          <View key={i} style={{ width: size, height: size }}>
            <Svg width={size} height={size} viewBox="0 0 24 24">
              <Defs>
                <LinearGradient id={`half${i}`} x1="0" x2="1" y1="0" y2="0">
                  <Stop offset="0.5" stopColor={colors.accentYours} stopOpacity="1" />
                  <Stop offset="0.5" stopColor={colors.accentYours} stopOpacity="0" />
                </LinearGradient>
              </Defs>
              <Path
                d={STAR}
                fill={fill === 1 ? colors.accentYours : fill === 0.5 ? `url(#half${i})` : 'none'}
                stroke={fill ? colors.accentYours : colors.borderStrong}
                strokeWidth={1.4}
                strokeLinejoin="round"
              />
            </Svg>
            {onChange ? (
              <View style={StyleSheet.absoluteFill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <View style={styles.halves}>
                  {[i * 2 - 1, i * 2].map((v) => (
                    <Pressable
                      key={v}
                      style={{ flex: 1 }}
                      hitSlop={{ top: 8, bottom: 8 }}
                      onPress={() => {
                        selectionHaptic();
                        onChange(value === v ? null : v);
                      }}
                    />
                  ))}
                </View>
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );

  if (!onChange) return row;
  return (
    <View style={styles.wrap}>
      {/* Excludes the star band (reaching the left screen edge) from Android's edge-to-edge back gesture. */}
      <GestureExclusion testID="stars-gesture-exclusion" style={styles.exclusion} />
      <GestureDetector gesture={pan}>{row}</GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'relative' },
  exclusion: { position: 'absolute', top: -8, bottom: -8, left: -24, right: -16 },
  row: { flexDirection: 'row', gap: STAR_GAP },
  halves: { flex: 1, flexDirection: 'row' },
});
