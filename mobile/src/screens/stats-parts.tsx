import { Image } from 'expo-image';
import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import type { components } from '@/api/schema';
import { Icon, type IconName } from '@/components/Icon';
import { PillFill } from '@/components/PillFill';
import { PressScale } from '@/components/PressScale';
import { ProgressBar } from '@/components/ProgressBar';
import { Roll, RollCounts } from '@/components/Roll';
import { Text } from '@/components/Text';
import { formatMoney, tmdbImage } from '@/lib/format';
import { duration, easeOut, fadeIn, ROLL_NUMBER, useReduceMotion } from '@/lib/motion';
import { useTheme } from '@/theme';

// The pieces the profile and the detailed statistics are built from: stat
// tiles, a months/days/hours duration, horizontal bars, a bar chart, ranked
// lists and people. Screening Room: big tabular numerals on the surface step,
// the accent only for what is yours.

type Person = components['schemas']['PersonStat'];

/** Minutes as months (30 days), days and hours. */
export function splitDuration(minutes: number): { months: number; days: number; hours: number } {
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  return { months: Math.floor(days / 30), days: days % 30, hours: hours % 24 };
}

/** "3d 4h" style, for small spaces. */
export function shortDuration(minutes: number): string {
  if (minutes > 0 && minutes < 60) return `${minutes}m`;
  const { months, days, hours } = splitDuration(minutes);
  const parts = [months ? `${months}mo` : '', days ? `${days}d` : '', hours || (!months && !days) ? `${hours}h` : ''];
  return parts.filter(Boolean).join(' ');
}

export const hours = (minutes: number) => `${Math.round(minutes / 60).toLocaleString()} h`;

/** A section heading with an optional "see all" chevron. */
export function SectionHead({ title, onMore, extra }: { title: string; onMore?: () => void; extra?: string }) {
  const { colors } = useTheme();
  const body = (
    <View style={styles.head}>
      <Text variant="title" style={{ flex: 1 }} accessibilityRole="header">
        {title}
        {extra ? (
          <Text variant="muted" num>
            {'  '}
            {extra}
          </Text>
        ) : null}
      </Text>
      {onMore ? <Icon name="chevron" size={22} color={colors.accentYours} /> : null}
    </View>
  );
  return onMore ? (
    <Pressable onPress={onMore} accessibilityRole="button" accessibilityHint="Shows more" hitSlop={6} style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
      {body}
    </Pressable>
  ) : (
    body
  );
}

/** A number with what it counts, on a rounded tile. */
export function StatTile({ value, label, icon, onPress, wide }: { value: string; label: string; icon?: IconName; onPress?: () => void; wide?: boolean }) {
  const { colors, radius } = useTheme();
  const baseStyle = [styles.tile, wide && { minWidth: 160 }, { backgroundColor: colors.bgSurface, borderRadius: radius.panel, borderCurve: 'continuous' as const }];
  const inner = (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        {icon ? <Icon name={icon} size={24} color={colors.accentYours} /> : null}
        <Roll center text={value} by={ROLL_NUMBER} variant="display" num style={{ fontSize: 30, lineHeight: 36 }} />
      </View>
      <Text variant="muted" numberOfLines={1}>
        {label}
      </Text>
    </>
  );
  if (!onPress) {
    return (
      <View accessible accessibilityLabel={`${value} ${label}`} style={baseStyle}>
        {inner}
      </View>
    );
  }
  return (
    <PressScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${value} ${label}`}
      style={({ pressed }) => [...baseStyle, { opacity: pressed ? 0.8 : 1 }]}
    >
      {inner}
    </PressScale>
  );
}

/** Months, days and hours, each a big numeral with its unit. */
export function Duration({ minutes, size = 30 }: { minutes: number; size?: number }) {
  const { months, days, hours: h } = splitDuration(minutes);
  const part = (n: number, unit: string) => (
    <View style={styles.durPart} key={unit}>
      <Text variant="display" num style={{ fontSize: size, lineHeight: size + 6 }}>
        {n}
      </Text>
      <Text variant="caption" style={styles.unit}>
        {unit}
      </Text>
    </View>
  );
  return (
    <View style={styles.duration} accessible accessibilityLabel={`${months} months, ${days} days, ${h} hours`}>
      {months ? part(months, months === 1 ? 'month' : 'months') : null}
      {months || days ? part(days, days === 1 ? 'day' : 'days') : null}
      {part(h, h === 1 ? 'hour' : 'hours')}
    </View>
  );
}

/** A card on the surface step. */
export function Card({
  title,
  children,
  right,
  flex,
}: {
  title?: string;
  children: ReactNode;
  right?: ReactNode;
  /** In a row: share it equally. */ flex?: boolean;
}) {
  const { colors, radius } = useTheme();
  return (
    <View style={[styles.card, flex && { flex: 1, flexBasis: 0, minWidth: 0 }, { backgroundColor: colors.bgSurface, borderRadius: radius.panel, borderCurve: 'continuous' }]}>
      {title || right ? (
        <View style={styles.cardHead}>
          {title ? (
            <Text variant="heading" style={{ flex: 1 }}>
              {title}
            </Text>
          ) : null}
          {right}
        </View>
      ) : null}
      {children}
    </View>
  );
}

/** Labelled horizontal bars, longest first as given. */
const localeNumber = (n: number) => n.toLocaleString();

export function BarList({ rows, format = localeNumber }: { rows: { label: string; value: number }[]; format?: (n: number) => string }) {
  const { colors } = useTheme();
  const reduced = useReduceMotion();
  const max = Math.max(1, ...rows.map((r) => r.value));
  const transition = reduced
    ? null
    : {
        transitionProperty: 'width' as const,
        transitionDuration: duration.slow,
        transitionTimingFunction: easeOut,
      };
  return (
    <View style={{ gap: 10 }}>
      {rows.map((r) => (
        <View key={r.label} style={styles.barRow} accessible accessibilityLabel={`${r.label}: ${format(r.value)}`}>
          <Text numberOfLines={1} style={{ width: 132 }}>
            {r.label}
          </Text>
          <View style={styles.barTrack}>
            <Animated.View
              testID="bar-list-fill"
              style={[
                styles.barFill,
                {
                  width: `${Math.max(2, (r.value / max) * 100)}%`,
                  backgroundColor: r.value ? colors.accentYours : colors.bgElevated,
                },
                transition,
              ]}
            />
          </View>
          <Text variant="muted" num style={{ width: 52, textAlign: 'right' }}>
            {format(r.value)}
          </Text>
        </View>
      ))}
    </View>
  );
}

/**
 * Vertical bars with labels under them; tapping one shows its value above
 * them, or tells the page (`picked`, `onPick`), which then shows it itself.
 */
export function BarChart({
  bars,
  format,
  height = 140,
  resetKey,
  picked: chosen,
  onPick,
}: {
  bars: { label: string; /** Spoken instead of a short label. */ name?: string; value: number }[];
  format: (n: number) => string;
  height?: number;
  /** Change to clear the tapped selection without unmounting the bars (so bar heights animate). */
  resetKey?: string;
  picked?: number;
  onPick?: (index: number) => void;
}) {
  const { colors } = useTheme();
  const reduced = useReduceMotion();
  const [picked, setPicked] = useState<number | null>(null);
  const [prevKey, setPrevKey] = useState(resetKey);
  if (resetKey !== prevKey) {
    setPrevKey(resetKey);
    setPicked(null);
  }
  // Tapping bars swaps the caption at once; a new period or measure rolls it.
  const [taps, setTaps] = useState(0);
  // Bars that only some periods have fade in, but not when the page opens.
  const [firstCount] = useState(bars.length);
  const [changed, setChanged] = useState(false);
  if (!changed && bars.length !== firstCount) setChanged(true);
  const max = Math.max(1, ...bars.map((b) => b.value));
  const shown = chosen ?? picked ?? bars.findLastIndex((b) => b.value > 0);
  const transition = reduced
    ? null
    : {
        transitionProperty: 'height' as const,
        transitionDuration: duration.slow,
        transitionTimingFunction: easeOut,
      };
  const slide = reduced ? null : { ...transition, transitionProperty: ['left' as const, 'width' as const] };
  const sparse = bars.length > 8;
  const slot = 100 / Math.max(1, bars.length);
  return (
    <View style={{ gap: 6 }}>
      {onPick ? null : (
        <Roll
          key={taps}
          text={shown >= 0 && bars[shown] ? `${bars[shown].label}: ${format(bars[shown].value)}` : 'Tap a bar for details'}
          by={ROLL_NUMBER}
          variant="caption"
          num
        />
      )}
      <View style={[styles.chart, { height }]}>
        {bars.map((b, i) => (
          // Keyed from the newest, which stays at the right when a period has more or fewer bars.
          <Animated.View key={bars.length - i} entering={changed ? fadeIn : undefined} style={[styles.chartSlot, { left: `${i * slot}%`, width: `${slot}%` }, slide]}>
            <Pressable
              onPress={() => {
                if (onPick) return onPick(i);
                setPicked(i);
                setTaps(taps + 1);
              }}
              accessibilityRole="button"
              accessibilityLabel={`${b.name ?? b.label}: ${format(b.value)}`}
              accessibilityState={onPick ? { selected: i === shown } : undefined}
              style={({ pressed }) => ({ flex: 1, opacity: pressed ? 0.75 : 1 })}
            >
              <Animated.View
                testID="bar-chart-fill"
                style={[
                  styles.chartFill,
                  {
                    height: Math.max(3, Math.round((b.value / max) * (height - 4))),
                    backgroundColor: i === shown ? colors.accentYours : b.value ? colors.borderStrong : colors.bgElevated,
                  },
                  transition,
                ]}
              />
            </Pressable>
          </Animated.View>
        ))}
      </View>
      <View style={styles.chartLabels}>
        {bars.map((b, i) =>
          // Many bars: every other one has a label, in the width of two.
          sparse && i % 2 ? null : (
            <Text
              key={`${b.label}-l${i}`}
              variant="caption"
              numberOfLines={1}
              style={{ flex: sparse && i < bars.length - 1 ? 2 : 1, textAlign: sparse ? 'left' : 'center', fontSize: 10.5 }}
            >
              {b.label}
            </Text>
          ),
        )}
      </View>
    </View>
  );
}

/**
 * This period's covered films against the number that pays for the plan.
 * A film you log fills the bar one step; "paid off" joins when it is.
 */
export function BreakEven({ done, need, what }: { done: number; need: number; what: string }) {
  const { colors } = useTheme();
  const paid = done >= need;
  return (
    <View style={{ gap: 6 }}>
      <View style={styles.line} accessible accessibilityLabel={`${done} of ${need} ${what}${paid ? ', paid off' : ''}`}>
        <RollCounts text={`${done} of ${need} ${what}`} num word={(i) => (i < 3 ? { variant: 'label' } : undefined)} />
        <Roll text={paid ? '· paid off' : ''} style={{ color: colors.deltaUp }} />
      </View>
      <ProgressBar percent={(done / Math.max(1, need)) * 100} label={`${done} of ${need}`} height={6} />
    </View>
  );
}

/** What a plan has saved (or cost) you so far. */
export function PlanBalance({ saved, currency, films, lost, variant }: { saved: number; currency?: string; films: number; /** The word for a loss. */ lost: string; variant?: 'muted' }) {
  const { colors } = useTheme();
  return (
    <RollCounts
      text={`${saved >= 0 ? 'Saved' : lost} ${formatMoney(Math.abs(saved), currency)} over ${films} covered ${films === 1 ? 'film' : 'films'}`}
      variant={variant}
      num
      word={(i) => (i === 1 ? { variant: 'label', style: { color: saved >= 0 ? colors.deltaUp : colors.deltaDown } } : undefined)}
    />
  );
}

/** A numbered list: rank, name, value. */
export function RankList({ rows }: { rows: { key: string; title: string; detail?: string; value: string; onPress?: () => void }[] }) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 4 }}>
      {rows.map((r, i) => (
        <Pressable
          key={r.key}
          onPress={r.onPress}
          disabled={!r.onPress}
          style={({ pressed }) => [styles.rank, r.onPress && pressed && { backgroundColor: colors.bgElevated }]}
          accessibilityRole={r.onPress ? 'button' : undefined}
        >
          <Text variant="heading" num style={{ width: 26, color: colors.accentYours }}>
            {i + 1}
          </Text>
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1}>{r.title}</Text>
            {r.detail ? (
              <Text variant="caption" numberOfLines={1}>
                {r.detail}
              </Text>
            ) : null}
          </View>
          <Text variant="muted" num>
            {r.value}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

/** People with their photos, ranked. */
export function PeopleList({ people, unit }: { people: Person[]; unit: (n: number) => string }) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 8 }}>
      {people.map((p, i) => (
        <View key={p.person_id} style={styles.rank} accessible accessibilityLabel={`${p.name}, ${unit(p.watches ?? 0)}`}>
          <Text variant="heading" num style={{ width: 26, color: colors.accentYours }}>
            {i + 1}
          </Text>
          <View style={[styles.face, { backgroundColor: colors.bgElevated }]}>
            {p.profile_path ? <Image source={{ uri: tmdbImage(p.profile_path, 'w185')! }} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
          </View>
          <Text style={{ flex: 1 }} numberOfLines={1}>
            {p.name}
          </Text>
          <Text variant="muted" num>
            {unit(p.watches ?? 0)}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** A small one-of-several switch (Week / Months / Year). */
export function MiniSegment<T extends string>({ options, value, onChange }: { options: [T, string][]; value: T; onChange: (v: T) => void }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.mini, { backgroundColor: colors.bgElevated }]} accessibilityRole="tablist">
      {options.map(([v, label]) => (
        <Pressable
          key={v}
          onPress={() => onChange(v)}
          accessibilityRole="tab"
          accessibilityState={{ selected: v === value }}
          style={styles.miniItem}
        >
          <PillFill on={v === value} color={colors.bgCanvas} radius={8} />
          <Text variant="label" style={{ color: v === value ? colors.textPrimary : colors.textMuted, fontSize: 13.5 }}>
            {label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  line: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 3.5 },
  tile: { paddingVertical: 14, paddingHorizontal: 16, gap: 2, minWidth: 120, alignItems: 'center' },
  duration: { flexDirection: 'row', alignItems: 'baseline', gap: 14, flexWrap: 'wrap' },
  durPart: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  unit: { textTransform: 'uppercase', letterSpacing: 0.6 },
  card: { padding: 16, gap: 12 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  barTrack: { flex: 1, height: 10, position: 'relative' },
  barFill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 5 },
  chart: { marginHorizontal: -2 },
  chartSlot: { position: 'absolute', top: 0, bottom: 0, paddingHorizontal: 2 },
  chartFill: { position: 'absolute', left: 0, right: 0, bottom: 0, borderRadius: 4, borderCurve: 'continuous' },
  chartLabels: { flexDirection: 'row' },
  rank: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 40, borderRadius: 8, borderCurve: 'continuous', paddingHorizontal: 4, marginHorizontal: -4 },
  face: { width: 40, height: 40, borderRadius: 20, overflow: 'hidden' },
  mini: { flexDirection: 'row', borderRadius: 10, borderCurve: 'continuous', padding: 3 },
  miniItem: { flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: 8, borderCurve: 'continuous' },
});
