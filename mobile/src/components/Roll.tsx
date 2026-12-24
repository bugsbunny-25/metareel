import { type ReactNode, useEffect, useState } from 'react';
import { type StyleProp, StyleSheet, type TextProps, useWindowDimensions, View, type ViewStyle } from 'react-native';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { duration, easeOutWorklet, ROLL_LINE, ROLL_NUMBER, ROLL_OUT_MS, useReduceMotion } from '@/lib/motion';

import { Text } from './Text';

type TextLook = Omit<TextProps, 'children' | 'onPress'> & { variant?: React.ComponentProps<typeof Text>['variant']; num?: boolean };

/** Slack for a busy screen: the old text is already invisible when it's taken away. */
const CLEAR_MS = ROLL_OUT_MS + duration.slow;

/**
 * One side of a roll. It moves by a shared value, not an entering animation:
 * those start late on a busy screen, with both texts invisible until then.
 */
function Layer({ from, to, center, bottom, children }: { from: number; to: number; center?: boolean; /** Line up with the new text's last line, not its first. */ bottom?: boolean; children: ReactNode }) {
  const reduced = useReduceMotion();
  const p = useSharedValue(from === to ? 1 : 0);
  const leaves = to !== 0;
  useEffect(() => {
    if (from === to) return;
    p.set(withTiming(1, { duration: leaves ? ROLL_OUT_MS : reduced ? duration.base : duration.slow, easing: easeOutWorklet, reduceMotion: ReduceMotion.Never }));
  }, [p, from, to, leaves, reduced]);
  const style = useAnimatedStyle(() => ({
    opacity: from === to ? 1 : leaves ? 1 - p.get() : p.get(),
    transform: [{ translateY: reduced ? 0 : from + (to - from) * p.get() }],
  }));
  return (
    <Animated.View style={[leaves && (bottom ? styles.oldBottom : styles.old), center && styles.center, style]} accessibilityElementsHidden={leaves} importantForAccessibility={leaves ? 'no-hide-descendants' : 'auto'}>
      {children}
    </Animated.View>
  );
}

/** "S01 E03" to "S01 E02": an episode taken back. */
function goesBack(from: string, to: string): boolean {
  const at = (t: string) => /^S(\d+) E(\d+)/.exec(t);
  const [a, b] = [at(from), at(to)];
  return !!a && !!b && +a[1] * 1e4 + +a[2] > +b[1] * 1e4 + +b[2];
}

/**
 * P3: text that changes in place. The old text rolls out and the new one in;
 * the first text is just there. It takes the new text's height, so large
 * text is never clipped. `back` rolls the other way, for a change undone.
 */
export function Roll({
  text,
  by = ROLL_LINE,
  back = false,
  center = false,
  look,
  containerStyle,
  ...rest
}: TextLook & {
  text: string;
  by?: number;
  back?: boolean;
  /** Both texts share a centre, as in a button. */
  center?: boolean;
  /** Draws the text when it isn't plain (e.g. orange stars). */
  look?: (text: string) => ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
}) {
  const [s, setS] = useState<{ text: string; old: string | null; oldWidth: number; n: number; back: boolean }>({ text, old: null, oldWidth: 0, n: 0, back: false });
  // The old text keeps its own width while it leaves, or a shorter one would cut it off ("Arriva…").
  const [width, setWidth] = useState(0);
  if (s.text !== text) setS({ text, old: s.text, oldWidth: width, n: s.n + 1, back: back || goesBack(s.text, text) });
  useEffect(() => {
    if (s.old == null) return;
    const t = setTimeout(() => setS((x) => (x.n === s.n ? { ...x, old: null } : x)), CLEAR_MS);
    return () => clearTimeout(t);
  }, [s.old, s.n]);
  // Turning an iPhone squeezes the page for a moment, and iOS then keeps drawing text in here cut to that
  // width ("Watc…"), though it's laid out in full. A new Text for the new window is drawn afresh.
  const { width: windowWidth } = useWindowDimensions();
  const draw = (t: string) => (
    <Text key={windowWidth} {...rest}>{look ? look(t) : t}</Text>
  );
  return (
    <View style={[styles.clip, center && styles.center, containerStyle, s.old ? { minWidth: s.oldWidth } : null]} onLayout={(e) => setWidth(Math.ceil(e.nativeEvent.layout.width))}>
      <Layer key={s.n} from={s.n ? (s.back ? -by : by) : 0} to={0} center={center}>
        {draw(s.text)}
      </Layer>
      {s.old ? (
        <Layer key={`old${s.n}`} from={0} to={s.back ? by : -by} center={center}>
          {draw(s.old)}
        </Layer>
      ) : null}
    </View>
  );
}

/**
 * P3 for more than one line: when `id` changes, what was drawn for the old
 * item rolls out and the new item's rolls in. Changes to the same item just
 * appear; `look` names the ones the old item must still show as it leaves.
 */
export function RollSwap<T>({ id, item, look = '', children }: { id: string; item: T; look?: string; children: (item: T) => ReactNode }) {
  const [s, setS] = useState<{ id: string; look: string; item: T; old: { item: T } | null; n: number }>({ id, look, item, old: null, n: 0 });
  if (s.id !== id) setS({ id, look, item, old: { item: s.item }, n: s.n + 1 });
  else if (s.look !== look) setS({ ...s, look, item });
  useEffect(() => {
    if (!s.old) return;
    const t = setTimeout(() => setS((x) => (x.n === s.n ? { ...x, old: null } : x)), CLEAR_MS);
    return () => clearTimeout(t);
  }, [s.old, s.n]);
  return (
    <View style={styles.swap}>
      <Layer key={s.n} from={s.n ? ROLL_LINE : 0} to={0}>
        {children(s.id === id ? item : s.item)}
      </Layer>
      {s.old ? (
        <Layer key={`old${s.n}`} from={0} to={-ROLL_LINE} bottom>
          {children(s.old.item)}
        </Layer>
      ) : null}
    </View>
  );
}

/** A space between words at the default text size. */
const SPACE = 3.5;

/**
 * A line of words and numbers ("5 shows · 40 episodes · 20h 05m") in which
 * only what changed rolls. Read out as one line.
 */
export function RollCounts({ text, style, word, ...rest }: TextLook & { text: string; /** How one word looks when it isn't like the rest (a bold count). */ word?: (index: number) => TextLook | undefined }) {
  const words = text.split(' ');
  const { fontScale } = useWindowDimensions();
  return (
    <View style={[styles.line, { columnGap: SPACE * fontScale }]} accessible accessibilityLabel={text}>
      {words.map((w, i) => (
        <Roll key={i} text={w} by={ROLL_NUMBER} style={style} {...rest} {...word?.(i)} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden', flexShrink: 1 },
  old: { position: 'absolute', left: 0, right: 0, top: 0 },
  oldBottom: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  swap: { justifyContent: 'flex-end' },
  center: { alignItems: 'center' },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline' },
});
