import { type ReactNode, type Ref, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, type ListViewToken, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EmptyPage, type EmptyPageProps } from '@/components/EmptyPage';
import { Icon } from '@/components/Icon';
import { Placeholder } from '@/components/Placeholder';
import { Roll, RollCounts } from '@/components/Roll';
import { CHROME_MAX_SCALE, Text } from '@/components/Text';
import type { Group } from '@/data/collections';
import { chunk } from '@/lib/chunk';
import { useFirstArrival } from '@/lib/first-arrival';
import { duration, easeOut, ROLL_NUMBER, useReduceMotion } from '@/lib/motion';
import { useTheme } from '@/theme';

import { posterGrid } from './grid';
import { ListDetail } from './ListDetail';
import { type CellMotion, MotionCell, MotionCells, STILL } from './MotionCell';
import { nativeRootHeader, type RootAction, RootActions, RootTitle, useRootSideInsets } from './root-header';
import { RowOnScreen, visibleRows } from './row-visible';
import { useTabBarSpace } from './tab-bar-space';
import { subscribeTabScrollToTop } from './tab-scroll';

type Segment<S extends string> = { key: S; label: string };

/** One line of the flat list: a group's heading, or a row of it (several tiles in the grid). */
type Line<T> =
  | { type: 'head'; key: string; id: string; title: string; count: number; collapsible: boolean; open: boolean }
  | { type: 'row'; key: string; items: T[] };

/** A row is on screen when half of it is, not when only the gap below it still is. */
const HALF_SEEN = { itemVisiblePercentThreshold: 50 };

/**
 * The TV and Movies tabs: a To watch / Upcoming switch pinned under the
 * title, a list or poster-grid view of grouped items, collapsible groups, and on wide windows the picked item beside the
 * list. The switch and the actions stay put while the list scrolls, so the
 * view can be changed from anywhere in it.
 */
export function CollectionScreen<T, S extends string>({
  title,
  tab,
  view,
  onView,
  segments,
  segment,
  onSegment,
  groups,
  itemKey,
  renderRow,
  renderTile,
  summary,
  summaryRight,
  loading,
  error,
  empty,
  filtered = false,
  refreshing,
  onRefresh,
  banner,
  detail,
  placeholder,
  motion = STILL,
}: {
  title: string;
  /** Tab route name so tapping the active tab scrolls to top on Android. */
  tab?: string;
  view: 'list' | 'grid';
  onView: (v: 'list' | 'grid') => void;
  segments: Segment<S>[];
  segment: S;
  onSegment: (s: S) => void;
  groups: Group<T>[];
  itemKey: (t: T) => string;
  renderRow: (t: T) => ReactNode;
  renderTile: (t: T, width: number) => ReactNode;
  summary?: string | null;
  /** Beside the summary: the list's Filter button. */
  summaryRight?: ReactNode;
  loading?: boolean;
  error?: boolean;
  /** What to say, and the next step, when there is nothing. */
  empty: EmptyPageProps;
  /** A filter emptied it: what shows once that's cleared was there all along, so it doesn't arrive. */
  filtered?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  banner?: ReactNode;
  detail: ReactNode | null;
  placeholder: string;
  /** From useFollow, for the list view: which rows may slide or leave now. */
  motion?: CellMotion;
}) {
  const { colors, gutter } = useTheme();
  const barSpace = useTabBarSpace();
  const insets = useSafeAreaInsets();
  // Both sides on Android (a landscape cutout can be on either; none on the
  // left beside a rail); iOS insets the list itself.
  const side = useRootSideInsets();
  const [width, setWidth] = useState(0);
  // Groups that start collapsed ("Haven't watched in a while") until opened.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const isCollapsed = (g: Group<T>) => toggled[g.key] ?? !!g.collapsed;

  // Each segment keeps its own scroll position: the list is remounted per
  // segment (so a switch never lands the new one mid-way down), and goes back
  // to where that segment was left once its content is laid out.
  const listRef = useRef<FlatList<Line<T>>>(null);
  const offsets = useRef<Partial<Record<S, number>>>({});
  const restoring = useRef<S | null>(null);
  const listHeight = useRef(0);
  useEffect(() => {
    if (!tab) return;
    return subscribeTabScrollToTop(tab, () => {
      restoring.current = null;
      listRef.current?.getScrollResponder()?.scrollTo({ y: 0, animated: true });
    });
  }, [tab]);
  const pickSegment = (s: S) => {
    if (s === segment) return;
    restoring.current = s;
    onSegment(s);
  };
  // Called as the remounted list's content grows (rows render in batches):
  // scroll as far toward the saved offset as the content allows, until it
  // fits or the user drags.
  const restoreScroll = (contentHeight: number) => {
    if (restoring.current !== segment) return;
    const y = offsets.current[segment];
    if (y == null || y <= 0) {
      restoring.current = null;
      return;
    }
    if (loading) return; // again when the content arrives
    const max = Math.max(0, contentHeight - listHeight.current);
    // A frame later: Android drops a scroll past the content it has laid out
    // so far. Scroll events stay unrecorded until the last step is sent.
    requestAnimationFrame(() => {
      listRef.current?.getScrollResponder()?.scrollTo({ y: Math.min(y, max), animated: false });
      if (max >= y && restoring.current === segment) restoring.current = null;
    });
  };

  // List to grid and back keeps the first show in view: the line it is on is
  // scrolled to once the other view is laid out.
  const [onScreen] = useState(visibleRows);
  const topItem = useRef<string | null>(null);
  const anchor = useRef<{ key: string; tries: number } | null>(null);
  const [onViewable] = useState(() => ({ viewableItems }: { viewableItems: ListViewToken[] }) => {
    const rows = viewableItems.map((v) => v.item as Line<T>).filter((l) => l.type === 'row');
    onScreen.set(new Set(rows.map((l) => l.key)));
    topItem.current = rows[0]?.key ?? null;
  });
  const pickView = (v: 'list' | 'grid') => {
    const key = topItem.current?.split('|')[0];
    anchor.current = key && (offsets.current[segment] ?? 0) > 0 ? { key, tries: 5 } : null;
    onView(v);
  };
  const toAnchor = () => {
    const a = anchor.current;
    if (!a) return;
    const index = lines.findIndex((l) => l.type === 'row' && l.items.some((t) => itemKey(t) === a.key));
    if (index < 0 || a.tries-- <= 0) {
      anchor.current = null;
      return;
    }
    requestAnimationFrame(() => {
      if (anchor.current !== a) return;
      anchor.current = null; // kept only if this fails, below
      retry.current = a;
      listRef.current?.scrollToIndex({ index, animated: false });
    });
  };
  const retry = useRef<{ key: string; tries: number } | null>(null);

  const pad = gutter.compact;
  const padLeft = pad + (nativeRootHeader ? 0 : side.left);
  const padRight = pad + (nativeRootHeader ? 0 : side.right);
  const gap = 12;
  const { cols, tileWidth } = posterGrid(width, padLeft, padRight, gap);

  // One flat list, headings included: a row can then slide from one group to another.
  const all: Line<T>[] = groups.flatMap((g) => {
    const open = !isCollapsed(g);
    const rows = !open ? [] : view === 'grid' ? chunk(g.data, cols) : g.data.map((t) => [t]);
    return [
      // A list of one group has no heading of its own.
      ...(g.title ? [{ type: 'head' as const, key: `head ${g.key}`, id: g.key, title: g.title, count: g.data.length, collapsible: !!g.collapsed, open }] : []),
      ...rows.map((items) => ({ type: 'row' as const, key: items.map(itemKey).join('|'), items })),
    ];
  });

  const first = useFirstArrival(all, !loading && !error && !filtered, `${segment} ${view}`);
  const lines = first.shown;
  const moves: CellMotion = first.arrived.size ? { ...(view === 'list' ? motion : STILL), arrived: first.arrived } : view === 'list' ? motion : STILL;

  const actions: RootAction[] = [
    view === 'grid'
      ? { label: 'List', sf: 'list.bullet', icon: 'list', onPress: () => pickView('list') }
      : { label: 'Grid', sf: 'square.grid.2x2', icon: 'grid', onPress: () => pickView('grid') },
  ];

  const line = summary && !first.waiting ? <RollCounts key={segment} text={summary} variant="muted" num /> : null;
  const list = (
    <View style={{ flex: 1, backgroundColor: colors.bgCanvas }} onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}>
      <View
        style={{
          paddingTop: nativeRootHeader ? 4 : insets.top + 12,
          paddingLeft: padLeft,
          paddingRight: padRight,
          gap: 10,
        }}
      >
        {nativeRootHeader ? (
          <RootActions actions={actions} />
        ) : (
          <View style={styles.titleRow}>
            <RootTitle>{title}</RootTitle>
            <RootActions actions={actions} />
          </View>
        )}
        <Segmented segments={segments} value={segment} onChange={pickSegment} />
      </View>
      <MotionCells value={moves}>
      <FlatList
        key={segment}
        ref={listRef as Ref<FlatList<Line<T>>>}
        style={{ flex: 1 }}
        onLayout={(e) => (listHeight.current = e.nativeEvent.layout.height)}
        onScroll={(e) => {
          if (restoring.current !== segment) offsets.current[segment] = e.nativeEvent.contentOffset.y;
        }}
        onScrollBeginDrag={() => {
          restoring.current = null;
          anchor.current = null;
        }}
        scrollEventThrottle={32}
        onContentSizeChange={(_, h) => {
          restoreScroll(h);
          toAnchor();
        }}
        onScrollToIndexFailed={({ index, averageItemLength }) => {
          // Not laid out yet: go near it, then try again as rows render.
          anchor.current = retry.current;
          listRef.current?.scrollToOffset({ offset: index * averageItemLength, animated: false });
          toAnchor();
        }}
        onViewableItemsChanged={onViewable}
        viewabilityConfig={HALF_SEEN}
        contentInsetAdjustmentBehavior={nativeRootHeader ? 'automatic' : undefined}
        contentContainerStyle={{ paddingLeft: padLeft, paddingRight: padRight, paddingTop: 8, paddingBottom: 32 + barSpace }}
        data={lines}
        keyExtractor={(l) => l.key}
        CellRendererComponent={MotionCell}
        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.textMuted} /> : undefined}
        ListHeaderComponent={
          <View style={{ gap: 10 }}>
            {summaryRight ? (
              <View style={styles.summary}>
                <View style={{ flex: 1 }}>{line}</View>
                {summaryRight}
              </View>
            ) : (
              line
            )}
            {banner}
          </View>
        }
        renderItem={({ item: line }) =>
          line.type === 'head' ? (
            <Pressable
              disabled={!line.collapsible}
              onPress={() => setToggled((t) => ({ ...t, [line.id]: line.open }))}
              accessibilityRole={line.collapsible ? 'button' : 'header'}
              accessibilityState={line.collapsible ? { expanded: line.open } : undefined}
              style={styles.sectionHead}
            >
              <View style={[styles.sectionPill, { backgroundColor: colors.bgElevated }]}>
                <Text variant="caption" style={styles.sectionText} maxFontSizeMultiplier={CHROME_MAX_SCALE}>
                  {line.title}
                </Text>
                {line.collapsible ? (
                  <>
                    <Roll text={String(line.count)} by={ROLL_NUMBER} variant="caption" num maxFontSizeMultiplier={CHROME_MAX_SCALE} />
                    <Icon name={line.open ? 'chevron-down' : 'chevron'} size={14} color={colors.textMuted} />
                  </>
                ) : null}
              </View>
            </Pressable>
          ) : view === 'grid' ? (
            <View style={[styles.gridRow, { gap }]}>
              {line.items.map((t) => (
                <View key={itemKey(t)}>{renderTile(t, tileWidth)}</View>
              ))}
            </View>
          ) : (
            <RowOnScreen rows={onScreen} id={line.key}>
              <View style={styles.listRow}>{renderRow(line.items[0])}</View>
            </RowOnScreen>
          )
        }
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator color={colors.textMuted} style={{ marginTop: 24 }} />
          ) : error ? (
            <Text variant="muted" style={{ marginTop: 16 }}>
              Couldn&apos;t load this. Pull to try again.
            </Text>
          ) : (
            <EmptyPage key={empty.heading} {...empty} leaving={first.leaving} />
          )
        }
      />
      </MotionCells>
    </View>
  );
  return <ListDetail list={list} detail={detail} placeholder={<Placeholder text={placeholder} />} />;
}

/** Tabs pinned under a root's title (TV and Movies' To watch / Upcoming, You's You / Diary / Library). */
export function Segmented<S extends string>({ segments, value, onChange }: { segments: Segment<S>[]; value: S; onChange: (s: S) => void }) {
  const { colors } = useTheme();
  const reduced = useReduceMotion();
  const share = 100 / segments.length;
  return (
    <View style={[styles.segments, { borderBottomColor: colors.borderSubtle }]} accessibilityRole="tablist">
      {segments.map((s) => {
        const on = s.key === value;
        return (
          <Pressable
            key={s.key}
            onPress={() => onChange(s.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={styles.segment}
          >
            <Text
              variant="label"
              maxFontSizeMultiplier={CHROME_MAX_SCALE}
              style={{ color: on ? colors.textPrimary : colors.textMuted, fontSize: 15, letterSpacing: 0.4, textTransform: 'uppercase' }}
            >
              {s.label}
            </Text>
          </Pressable>
        );
      })}
      <Animated.View
        style={[
          styles.underline,
          { width: `${share}%`, left: `${share * segments.findIndex((s) => s.key === value)}%`, backgroundColor: colors.textPrimary },
          reduced ? null : { transitionProperty: 'left', transitionDuration: duration.base, transitionTimingFunction: easeOut },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  summary: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  segments: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth },
  segment: { flex: 1, alignItems: 'center', paddingVertical: 10, paddingBottom: 12 },
  underline: { position: 'absolute', bottom: -StyleSheet.hairlineWidth, height: 2, pointerEvents: 'none' },
  sectionHead: { alignItems: 'center', marginTop: 18, marginBottom: 10 },
  sectionPill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 7, borderRadius: 16, borderCurve: 'continuous' },
  sectionText: { textTransform: 'uppercase', letterSpacing: 0.6, fontSize: 12.5 },
  gridRow: { flexDirection: 'row', marginBottom: 18 },
  listRow: { marginBottom: 12, width: '100%', maxWidth: 760, alignSelf: 'center' },
});
