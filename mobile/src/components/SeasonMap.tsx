import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { ReduceMotion, useAnimatedProps, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { mapHeight, perLine, type Square, squaresPath } from '@/data/season-map';
import { duration, easeOutWorklet } from '@/lib/motion';
import { useTheme } from '@/theme';

import { Panel } from './Screen';
import { CHROME_MAX_SCALE, Text } from './Text';

const AnimatedPath = Animated.createAnimatedComponent(Path);

export type SeasonLine = { season: number; squares: Square[] };

/**
 * A show at a glance: a line per season, a square per episode (long seasons
 * wrap). A line opens its season. Each line is a few paths, not a view per
 * square, so a show with a thousand episodes stays light.
 */
export function SeasonMap({ seasons, current, onPick }: { seasons: SeasonLine[]; current: number; onPick: (season: number) => void }) {
  const [width, setWidth] = useState(0);
  const columns = perLine(width);
  if (!seasons.some((s) => s.squares.length)) return null;
  return (
    <Panel>
      <View style={styles.lines}>
        {seasons.map((s, i) => {
          const seen = s.squares.filter((x) => x === 'seen').length;
          return (
            <Pressable
              key={s.season}
              onPress={() => onPick(s.season)}
              accessibilityRole="button"
              accessibilityState={{ selected: s.season === current }}
              accessibilityLabel={`Season ${s.season}, ${seen} of ${s.squares.length} watched`}
              hitSlop={{ left: 16, right: 16 }}
              style={({ pressed }) => [styles.line, { opacity: pressed ? 0.6 : 1 }]}
            >
              <Label season={s.season} on={s.season === current} />
              <View style={styles.squares} onLayout={i ? undefined : (e) => setWidth(e.nativeEvent.layout.width)}>
                {width ? <Squares key={columns} squares={s.squares} columns={columns} /> : null}
              </View>
            </Pressable>
          );
        })}
      </View>
    </Panel>
  );
}

function Label({ season, on }: { season: number; on: boolean }) {
  const { colors } = useTheme();
  return (
    <Text variant="caption" num maxFontSizeMultiplier={CHROME_MAX_SCALE} style={[styles.label, { color: on ? colors.textPrimary : colors.textMuted }]}>
      S{season}
    </Text>
  );
}

const where = (squares: Square[], ...kinds: Square[]) => squares.flatMap((s, i) => (kinds.includes(s) ? [i] : []));

function Squares({ squares, columns }: { squares: Square[]; columns: number }) {
  const { colors } = useTheme();
  // The squares that just filled come in together, like the bar (P2). What was filled before is just there.
  const [s, setS] = useState({ squares, fresh: [] as number[], n: 0 });
  if (s.squares.join() !== squares.join()) {
    const was = s.squares;
    setS({ squares, fresh: where(squares, 'seen').filter((i) => was[i] !== 'seen'), n: s.n + 1 });
  }
  const settled = where(squares, 'seen').filter((i) => !s.fresh.includes(i));
  const height = mapHeight(squares.length, columns);
  return (
    <Svg width="100%" height={height} accessible={false}>
      <Path d={squaresPath(where(squares, 'ahead'), columns, 0.75)} fill="none" stroke={colors.borderStrong} strokeWidth={1.2} strokeDasharray={[2.2, 2.2]} />
      {/* A filling square keeps its outline until its colour covers it. */}
      <Path d={squaresPath([...where(squares, 'aired'), ...s.fresh], columns, 0.75)} fill="none" stroke={colors.textMuted} strokeWidth={1.2} />
      <Path d={squaresPath(where(squares, 'next'), columns, 1)} fill="none" stroke={colors.textPrimary} strokeWidth={2} />
      <Path d={squaresPath(settled, columns, 0)} fill={colors.accentYours} />
      {s.fresh.length ? <Filling key={s.n} d={squaresPath(s.fresh, columns, 0)} color={colors.accentYours} /> : null}
    </Svg>
  );
}

function Filling({ d, color }: { d: string; color: string }) {
  const p = useSharedValue(0);
  useEffect(() => {
    // Only a fade, which is also what Reduce Motion asks for.
    p.set(withTiming(1, { duration: duration.slow, easing: easeOutWorklet, reduceMotion: ReduceMotion.Never }));
  }, [p]);
  const fade = useAnimatedProps(() => ({ fillOpacity: p.get() }));
  return <AnimatedPath testID="squares-filling" d={d} fill={color} animatedProps={fade} />;
}

const styles = StyleSheet.create({
  lines: { gap: 0, marginVertical: -4 },
  // Lower than a full-size target so it reads as one map; the season chips under it do the same job at full size.
  line: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 28, paddingVertical: 5 },
  label: { minWidth: 26 },
  squares: { flex: 1 },
});
