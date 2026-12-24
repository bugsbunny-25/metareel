import { router, Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { EmptyPage } from '@/components/EmptyPage';
import { PressScale } from '@/components/PressScale';
import { RollCounts } from '@/components/Roll';
import { Panel } from '@/components/Screen';
import { CHROME_MAX_SCALE, Text } from '@/components/Text';
import { useDiscs } from '@/discs/data';
import { DiscCase, DiscSpine } from '@/discs/parts';
import { CASE, type DiscCopy, HIGHLIGHT, isBoxSet, label, MEDIA_FORMATS, type MediaFormat } from '@/discs/vocab';
import { MotionCell, MotionCells } from '@/layout/MotionCell';
import { useTabBarSpace } from '@/layout/tab-bar-space';
import { chunk } from '@/lib/chunk';
import { formatMoney } from '@/lib/format';
import { tabBodyScroll } from '@/layout/TabbedRoot';
import { useTabScrollToTop } from '@/layout/tab-scroll';
import { useWhileFocused } from '@/lib/follow';
import { useListChanges } from '@/lib/list-changes';
import { duration, layoutTransition } from '@/lib/motion';
import { usePullToRefresh } from '@/lib/refresh';
import { StatTile } from '@/screens/stats-parts';
import { useTheme } from '@/theme';

/**
 * Your disc collection as it stands in a cabinet: one shelf per format, spines in
 * title order. Tap a spine to pull it out (its cover, edition, picture and
 * sound, what you paid); tap again or Open for everything about it: a box
 * set lists its discs, each disc its film or show. Cases shows the fronts
 * instead. Scan adds a disc from its barcode. You's Collection page, and
 * /collection on its own (standalone, with its own title).
 */
export function CollectionView({ standalone }: { standalone?: boolean }) {
  const { colors, gutter, radius } = useTheme();
  const barSpace = useTabBarSpace();
  const listRef = useRef<FlatList<DiscCopy[]>>(null);
  useTabScrollToTop(standalone ? undefined : '(you)', () => listRef.current?.scrollToOffset({ offset: 0, animated: true }));
  const discs = useDiscs();
  const pull = usePullToRefresh(() => discs.refetch());
  const { width } = useWindowDimensions();
  const [view, setView] = useState<'shelf' | 'cases'>('shelf');
  const [format, setFormat] = useState<MediaFormat | ''>('');
  const [filtered, setFiltered] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);

  // A disc added or removed on another page moves its shelf when you're back.
  const data = useWhileFocused(discs.data);
  const items = data?.items ?? [];
  const totals = data?.totals;
  // Shelves that come later (a filter, a first disc of a format) fade in; the page itself just opens.
  const [first, setFirst] = useState(data);
  if (!first && data) setFirst(data);
  const fades = filtered || (!!first && data !== first);
  const rows = items.filter((c) => !format || c.release?.media_format === format || c.release?.parts.some((p) => p.media_format === format));
  const shelves = MEDIA_FORMATS.map(
    ([f, l]) => [f, l, rows.filter((c) => c.release?.media_format === f).sort((a, b) => (a.release?.title ?? '').localeCompare(b.release?.title ?? ''))] as const,
  ).filter(([, , cs]) => cs.length);
  const formats = MEDIA_FORMATS.filter(([f]) => totals?.by_format[f]);
  const spend = totals?.spend[0];
  const pickedCopy = items.find((c) => c.id === picked);
  const cols = Math.max(3, Math.floor((Math.min(width, 760) - gutter.compact * 2 + 12) / 124));
  const caseW = Math.floor((Math.min(width, 760) - gutter.compact * 2 - (cols - 1) * 12) / cols);
  // Cases is a virtualized grid (rows of cols), so a big collection only
  // draws the covers on screen; everything above it is the list's header.
  const caseRows = view === 'cases' ? chunk(rows.filter((c) => c.release), cols) : [];

  function tap(c: DiscCopy) {
    if (picked === c.id) router.push({ pathname: '/disc/[id]', params: { id: String(c.id) } });
    else setPicked(c.id);
  }

  return (
    <FlatList
      ref={listRef}
      style={{ backgroundColor: colors.bgCanvas }}
      contentInsetAdjustmentBehavior={standalone ? 'automatic' : tabBodyScroll.contentInsetAdjustmentBehavior}
      contentContainerStyle={{
        padding: gutter.compact,
        paddingTop: standalone ? gutter.compact : tabBodyScroll.paddingTop,
        paddingBottom: 40 + barSpace,
      }}
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.textMuted} />}
      data={caseRows}
      keyExtractor={(row) => row.map((c) => c.id).join('|')}
      ItemSeparatorComponent={RowGap}
      ListHeaderComponent={
        <>
          {standalone ? <Stack.Screen options={{ headerTitle: 'Collection' }} /> : null}
          <View style={[styles.column, { paddingBottom: caseRows.length ? 16 : 0 }]}>
            {items.length || !data ? <Button title="Scan a barcode" onPress={() => router.push('/scan-disc')} /> : null}

            {discs.isPending ? <ActivityIndicator color={colors.textMuted} /> : null}
            {discs.error ? (
              <Panel>
                <Text variant="muted">Your collection didn’t load: {discs.error.message}</Text>
              </Panel>
            ) : null}
            {data && !items.length ? (
              <EmptyPage
                heading="Your shelf is empty"
                text="Scan the barcode on a DVD, Blu-ray or 4K disc, and its release, films and what you paid are kept here."
                action={{ title: 'Scan a barcode', onPress: () => router.push('/scan-disc') }}
                leaving
              />
            ) : null}

            {totals && items.length ? (
              <>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
                  <StatTile value={String(totals.copies)} label={`Releases · ${totals.discs} discs`} />
                  <StatTile value={spend ? formatMoney(spend.minor, spend.currency) : '–'} label={spend ? `Spent · ${spend.copies} priced` : 'Add prices'} wide />
                  <StatTile value={String(totals.titles)} label="Films & shows" />
                  <StatTile value={String(totals.box_sets)} label="Box sets" />
                </ScrollView>

                <View
                  style={[
                    styles.mix,
                    {
                      backgroundColor: colors.bgSurface,
                      borderRadius: radius.panel,
                      borderCurve: 'continuous',
                    },
                  ]}
                >
                  <View style={styles.bar}>
                    {formats.map(([f]) => (
                      <View
                        key={f}
                        style={{
                          flex: totals.by_format[f],
                          backgroundColor: CASE[f].chart,
                        }}
                      />
                    ))}
                  </View>
                  <View style={styles.legend}>
                    {formats.map(([f, l]) => (
                      <View key={f} style={{ flexDirection: 'row' }}>
                        <Text variant="muted" style={{ color: CASE[f].chart }}>
                          ■{' '}
                        </Text>
                        <RollCounts text={`${l} ${totals.by_format[f]}`} variant="muted" num />
                      </View>
                    ))}
                  </View>
                </View>

                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                  <Chip
                    label="Everything"
                    selected={!format}
                    onPress={() => {
                      setFiltered(true);
                      setFormat('');
                    }}
                  />
                  {formats.map(([f, l]) => (
                    <Chip
                      key={f}
                      label={l}
                      selected={format === f}
                      onPress={() => {
                        setFiltered(true);
                        setFormat(format === f ? '' : f);
                      }}
                    />
                  ))}
                  <View style={{ width: 8 }} />
                  <Chip label="Shelf" selected={view === 'shelf'} onPress={() => setView('shelf')} />
                  <Chip label="Cases" selected={view === 'cases'} onPress={() => setView('cases')} />
                </ScrollView>
              </>
            ) : null}

            {view === 'shelf' && items.length ? (
              <Animated.View
                layout={layoutTransition}
                style={[
                  styles.cabinet,
                  {
                    backgroundColor: colors.bgSurface,
                    borderRadius: radius.panel,
                    borderCurve: 'continuous',
                  },
                ]}
              >
                {shelves.map(([f, l, cs]) => (
                  <Animated.View
                    key={f}
                    entering={fades ? FadeIn.duration(duration.base) : undefined}
                    exiting={FadeOut.duration(duration.fast)}
                    layout={layoutTransition}
                    style={{ gap: 8 }}
                  >
                    <RollCounts text={`${l} ${cs.length}`} variant="label" word={(i) => (i === l.split(' ').length ? { variant: 'muted' } : undefined)} />
                    <Spines key={format} copies={cs} picked={picked} onTap={tap} />
                    <View style={[styles.plank, { backgroundColor: colors.bgElevated }]} />
                    {pickedCopy?.release && cs.some((c) => c.id === picked) ? (
                      <Animated.View
                        key={pickedCopy.id}
                        entering={FadeIn.duration(duration.base)}
                        exiting={FadeOut.duration(duration.fast)}
                        layout={layoutTransition}
                      >
                        <PulledOut copy={pickedCopy} />
                      </Animated.View>
                    ) : null}
                  </Animated.View>
                ))}
              </Animated.View>
            ) : null}
          </View>
        </>
      }
      renderItem={({ item: row }) => (
        <View style={[styles.column, styles.caseRow]}>
          {row.map((c) => (
            <PressScale
              key={c.id}
              style={({ pressed }) => ({ width: caseW, gap: 4, opacity: pressed ? 0.85 : 1 })}
              onPress={() =>
                router.push({
                  pathname: '/disc/[id]',
                  params: { id: String(c.id) },
                })
              }
              accessibilityRole="button"
            >
              <DiscCase release={c.release!} width={caseW} />
              <Text variant="label" numberOfLines={1} style={{ fontSize: 14 }}>
                {c.release!.title}
              </Text>
              <Text variant="caption" numberOfLines={1}>
                {label(c.release!.media_format)}
                {c.release!.edition ? ` · ${c.release!.edition}` : ''}
              </Text>
            </PressScale>
          ))}
        </View>
      )}
    />
  );
}

const RowGap = () => <View style={{ height: 12 }} />;

type Spine = { key: string; copy: DiscCopy };
const SPINES = { key: (s: Spine) => s.key, same: (a: Spine, b: Spine) => a.copy === b.copy, tail: true };

/** One shelf's spines. A new disc opens a slot and fades in; a removed one leaves and its gap closes. */
function Spines({ copies, picked, onTap }: { copies: DiscCopy[]; picked: number | null; onTap: (c: DiscCopy) => void }) {
  const { shown, motion } = useListChanges(
    copies.filter((c) => c.release).map((copy) => ({ key: String(copy.id), copy })),
    SPINES,
  );
  return (
    <MotionCells value={motion}>
      <FlatList
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.spines}
        data={shown}
        CellRendererComponent={MotionCell}
        extraData={picked}
        renderItem={({ item: { copy: c } }) => (
          <Pressable
            onPress={() => onTap(c)}
            accessibilityRole="button"
            accessibilityLabel={`${c.release!.title}${c.release!.edition ? `, ${c.release!.edition}` : ''}`}
            accessibilityHint={picked === c.id ? 'Opens it' : 'Pulls it off the shelf'}
          >
            <DiscSpine release={c.release!} height={176} lifted={picked === c.id} />
          </Pressable>
        )}
      />
    </MotionCells>
  );
}

/** A spine pulled off the shelf: its cover and the essentials. */
function PulledOut({ copy }: { copy: DiscCopy }) {
  const { colors, radius } = useTheme();
  const r = copy.release!;
  return (
    <PressScale
      onPress={() => router.push({ pathname: '/disc/[id]', params: { id: String(copy.id) } })}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.pulled,
        { backgroundColor: colors.bgElevated, borderRadius: radius.panel, borderCurve: 'continuous', opacity: pressed ? 0.85 : 1 },
      ]}
    >
      <DiscCase release={r} width={104} />
      <View style={{ flex: 1, gap: 4 }}>
        <Text variant="caption">
          {label(r.media_format)}
          {isBoxSet(r) ? ` · ${r.disc_count} discs` : ''}
        </Text>
        <Text variant="heading" numberOfLines={2}>
          {r.title}
        </Text>
        {r.edition ? (
          <Text variant="muted" numberOfLines={1}>
            {r.edition}
          </Text>
        ) : null}
        {r.highlights.length ? (
          <View style={styles.badges}>
            {r.highlights.slice(0, 3).map((h) => (
              <Text key={h} maxFontSizeMultiplier={CHROME_MAX_SCALE} style={[styles.badge, { backgroundColor: colors.bgSurface }]}>
                {HIGHLIGHT[h]}
              </Text>
            ))}
          </View>
        ) : null}
        <Text variant="muted" num numberOfLines={1}>
          {[copy.price_minor != null ? formatMoney(copy.price_minor, copy.currency) : '', copy.retailer].filter(Boolean).join(' · ') || 'Open for details'}
        </Text>
      </View>
    </PressScale>
  );
}

const styles = StyleSheet.create({
  column: { gap: 16, width: '100%', maxWidth: 760, alignSelf: 'center' },
  mix: { padding: 14, gap: 10 },
  bar: {
    flexDirection: 'row',
    height: 12,
    borderRadius: 6,
    overflow: 'hidden',
    gap: 2,
  },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4 },
  cabinet: { padding: 14, gap: 22 },
  spines: {
    alignItems: 'flex-end',
    gap: 3,
    paddingTop: 16,
    paddingHorizontal: 2,
  },
  plank: { height: 10, borderRadius: 3, borderCurve: 'continuous', marginTop: -8, marginHorizontal: -6 },
  pulled: { flexDirection: 'row', gap: 14, padding: 12, marginTop: 4 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  badge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
    borderCurve: 'continuous',
    overflow: 'hidden',
    fontSize: 11,
    fontWeight: '700',
  },
  caseRow: { flexDirection: 'row', gap: 12 },
});
