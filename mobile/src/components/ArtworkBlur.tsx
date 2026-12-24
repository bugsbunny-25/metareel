import { Image } from 'expo-image';
import { SoftMask } from 'soft-mask';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, StyleSheet } from 'react-native';

import { duration } from '@/lib/motion';

/** Each copy is more out of focus than the one above it, and starts lower: [from, to, blur]. Heights are parts of `at`. */
const LEVELS = [
  [0.62, 0.84, 4],
  [0.74, 0.97, 11],
  [0.86, 1.1, 24],
] as const;
// Android blurs a quarter-size copy of the picture, so its numbers are smaller.
const strength = (blur: number) => (process.env.EXPO_OS === 'android' ? Math.max(1, Math.round(blur / 4)) : blur * 2);

/** Artwork may go out of focus: this build can, and Reduce Transparency (iOS) is off. */
export function useArtworkBlur(): boolean {
  const [plain, setPlain] = useState(false);
  useEffect(() => {
    let current = true;
    AccessibilityInfo.isReduceTransparencyEnabled().then((on) => {
      if (current) setPlain(on);
    }, () => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setPlain);
    return () => {
      current = false;
      sub.remove();
    };
  }, []);
  return !!SoftMask && !plain;
}

/**
 * The same picture over itself, softly out of focus towards the bottom. Goes
 * over an Image that covers the same box, once that has loaded.
 */
export function ArtworkBlur({ uri, at }: { /** A w780 picture: the strengths are for that size. */ uri: string; /** Where words start, 0..1 from the top. */ at: number }) {
  const Mask = SoftMask;
  if (!Mask) return null;
  return LEVELS.map(([from, to, blur]) => (
    <Mask key={blur} testID="artwork-blur" from={from * at} to={to * at} style={styles.fill}>
      <Image source={{ uri }} blurRadius={strength(blur)} style={StyleSheet.absoluteFill} contentFit="cover" transition={duration.slow} accessible={false} />
    </Mask>
  ));
}

const styles = StyleSheet.create({ fill: { ...StyleSheet.absoluteFill, pointerEvents: 'none' } });
