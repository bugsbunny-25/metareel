import { type ReactNode, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { ReduceMotion, useAnimatedProps, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { DRAW_MS, duration, easeOutWorklet, useReduceMotion } from '@/lib/motion';
import { useTheme } from '@/theme';

import { Icon } from './Icon';

const AnimatedPath = Animated.createAnimatedComponent(Path);

const CHECK = 'M4.5 10.5l3.5 3.5 7.5-8';
/** A little over the check's length, so nothing shows before it is drawn. */
const CHECK_LENGTH = 18;

/** 0 to 1 as `on` turns true. What is on from the first frame is just there. */
function useDraw(on: boolean) {
  const p = useSharedValue(on ? 1 : 0);
  const [was] = useState(on);
  useEffect(() => {
    if (on === was && p.get() === (on ? 1 : 0)) return;
    // Under Reduce Motion this is only a fade (see the styles), so it still runs.
    p.set(withTiming(on ? 1 : 0, { duration: on ? DRAW_MS : duration.base, easing: easeOutWorklet, reduceMotion: ReduceMotion.Never }));
  }, [on, was, p]);
  return p;
}

/** P1: a tick that draws itself when `on` turns true and un-draws when it turns false. */
export function DrawnCheck({ on, size, color }: { on: boolean; size: number; color: string }) {
  const p = useDraw(on);
  const reduced = useReduceMotion();
  const stroke = useAnimatedProps(() => ({
    strokeDashoffset: reduced ? 0 : CHECK_LENGTH * (1 - p.get()),
    opacity: reduced ? p.get() : p.get() > 0 ? 1 : 0,
  }));
  return (
    <Svg width={size} height={size} viewBox="0 0 20 20" accessible={false}>
      <AnimatedPath
        d={CHECK}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
        strokeDasharray={[CHECK_LENGTH, CHECK_LENGTH]}
        animatedProps={stroke}
      />
    </Svg>
  );
}

/** P1: a tick for something that has just happened: it draws itself as it appears. */
export function DoneTick({ size }: { size: number }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setOn(true), 0);
    return () => clearTimeout(t);
  }, []);
  return <TickMark state={on ? 'saved' : 'idle'} size={size} idle={null} />;
}

/** P1: a bookmark for something that has just been saved: it fills as it appears. */
export function DoneBookmark({ size, color }: { size: number; color: string }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setOn(true), 0);
    return () => clearTimeout(t);
  }, []);
  return <DrawnBookmark on={on} size={size} color={color} onColor={color} />;
}

/** P1: a bookmark whose fill comes in when `on` turns true. */
export function DrawnBookmark({ on, size, color, onColor }: { on: boolean; size: number; color: string; onColor: string }) {
  const p = useDraw(on);
  const reduced = useReduceMotion();
  const fill = useAnimatedStyle(() => ({ opacity: p.get(), transform: [{ scale: reduced ? 1 : 0.9 + 0.1 * p.get() }] }));
  return (
    <View style={{ width: size, height: size }}>
      <Icon name="bookmark" size={size} color={on ? onColor : color} />
      <Animated.View style={[StyleSheet.absoluteFill, fill]}>
        <Icon name="bookmark-fill" size={size} color={onColor} />
      </Animated.View>
    </View>
  );
}

/** queued: a bulk mark that waits for the reply before its ticks draw. */
export type TickState = 'idle' | 'queued' | 'saving' | 'saved';

/**
 * A tick in its ring: `idle` is what it looks like before; saving is a drawn
 * tick in a dashed ring, saved the same in a solid one, so the two differ by
 * more than colour. The ring is its own layer: Android redraws a rounded view
 * square when its background changes.
 */
export function TickMark({ state, size, idle }: { state: TickState; size: number; idle: ReactNode }) {
  const { colors } = useTheme();
  const reduced = useReduceMotion();
  const on = state !== 'idle';
  const drawn = on && state !== 'queued';
  const p = useDraw(drawn);
  const settle = useAnimatedStyle(() => ({ transform: [{ scale: reduced ? 1 : 0.9 + 0.1 * p.get() }] }));
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      {on ? null : idle}
      <Animated.View
        style={[StyleSheet.absoluteFill, styles.box, settle]}
        testID={on ? `tick-${state}` : undefined}
        accessible={false}
      >
        {on ? (
          <View
            style={[
              StyleSheet.absoluteFill,
              { borderRadius: size / 2, borderWidth: size > 32 ? 2 : 1.6, borderColor: colors.accentYours, borderStyle: state === 'saved' ? 'solid' : 'dashed' },
            ]}
          />
        ) : null}
        <DrawnCheck on={drawn} size={Math.round(size * (size > 32 ? 0.55 : 0.72))} color={colors.accentYours} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({ box: { alignItems: 'center', justifyContent: 'center' } });
