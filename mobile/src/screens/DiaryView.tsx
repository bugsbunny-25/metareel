import { router } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, View } from 'react-native';

import type { components } from '@/api/schema';
import { EmptyPage } from '@/components/EmptyPage';
import { Placeholder } from '@/components/Placeholder';
import { Text } from '@/components/Text';
import { recentDistinct } from '@/data/collections';
import { type DiaryLine, diaryLines } from '@/data/diary-lines';
import { useDiary, useRatingStats, useRecentWatches, useStatsSummary } from '@/data/queries';
import { useTabBarSpace } from '@/layout/tab-bar-space';
import { useFirstArrival } from '@/lib/first-arrival';
import { useWhileFocused } from '@/lib/follow';
import { useListChanges } from '@/lib/list-changes';
import { usePullToRefresh } from '@/lib/refresh';
import { ListDetail, useTwoPane } from '@/layout/ListDetail';
import { MotionCell, MotionCells } from '@/layout/MotionCell';
import { tabBodyScroll } from '@/layout/TabbedRoot';
import { useTabScrollToTop } from '@/layout/tab-scroll';
import { useOutbox } from '@/offline';
import { MonthBand, RatingsChart, RecentRow, TimelineRow, TotalRow } from '@/screens/diary-parts';
import { WatchView } from '@/screens/WatchView';
import { useTheme } from '@/theme';

type Entry = components['schemas']['WatchEntry'];
const LINES = { key: (l: DiaryLine) => l.key };

/**
 * You's Diary page: the latest films and shows as posters, how you rate,
 * your totals, then every watch by month with its day, newest first. A log
 * still waiting to sync is already in its place, and says so.
 */
export function DiaryView() {
  const { colors, gutter } = useTheme();
  const barSpace = useTabBarSpace();
  const listRef = useRef<FlatList<DiaryLine>>(null);
  useTabScrollToTop('(you)', () => listRef.current?.scrollToOffset({ offset: 0, animated: true }));
  const scroll = tabBodyScroll;
  const diary = useDiary();
  const films = useRecentWatches('movie', 20);
  const shows = useRecentWatches('tv', 40);
  const ratings = useRatingStats();
  const rated = useWhileFocused(ratings.data);
  const thisYear = `${new Date().getFullYear()}-01-01`;
  const all = useStatsSummary();
  const year = useStatsSummary(thisYear);
  const totals = useWhileFocused(all.data?.totals);
  const yearTotals = useWhileFocused(year.data?.totals);
  const twoPane = useTwoPane();
  const [selected, setSelected] = useState<number | null>(null);
  const [width, setWidth] = useState(0);

  // What changed while another page covered this one plays when you're back.
  const pages = useWhileFocused(diary.data)?.pages;
  const queue = useWhileFocused(useOutbox());
  const lines = useMemo(() => diaryLines((pages ?? []).flatMap((p) => p.watches ?? []), queue), [pages, queue]);
  const { shown: listed, motion: moves } = useListChanges(lines, LINES);
  const first = useFirstArrival(listed, !!pages && !diary.isError);
  const shown = first.shown;
  const motion = first.arrived.size ? { ...moves, arrived: first.arrived } : moves;
  const open = (w: Entry) => (twoPane ? setSelected(w.id!) : router.push({ pathname: '/watch/[id]', params: { id: String(w.id) } }));
  const pull = usePullToRefresh(() => Promise.all([diary.refetch(), films.refetch(), shows.refetch(), ratings.refetch(), all.refetch(), year.refetch()]));
  const pad = gutter.compact;

  const list = (
    <MotionCells value={motion}>
    <FlatList
      ref={listRef}
      style={{ backgroundColor: colors.bgCanvas }}
      contentInsetAdjustmentBehavior={scroll.contentInsetAdjustmentBehavior}
      contentContainerStyle={{ paddingTop: scroll.paddingTop, paddingHorizontal: pad, paddingBottom: 32 + barSpace, width: '100%', maxWidth: 760, alignSelf: 'center' }}
      data={shown}
      keyExtractor={(l) => l.key}
      CellRendererComponent={MotionCell}
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.textMuted} />}
      onEndReached={() => diary.hasNextPage && !diary.isFetchingNextPage && void diary.fetchNextPage()}
      ListHeaderComponent={
        <View style={{ gap: 18, marginBottom: 12 }} onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}>
          <RecentRow title="Recent films" watches={recentDistinct(films.data?.watches ?? [], 4)} width={width} onOpen={open} />
          <RecentRow title="Recent shows" watches={recentDistinct(shows.data?.watches ?? [], 4)} width={width} onOpen={open} />
          {rated?.rated ? <RatingsChart buckets={rated.distribution ?? []} rated={rated.rated} average={rated.average} /> : null}
          {totals && shown.length ? (
            <View>
              <TotalRow label="Films" total={totals.movie_watches} thisYear={yearTotals?.movie_watches} />
              <TotalRow label="Episodes" total={totals.episode_watches} thisYear={yearTotals?.episode_watches} />
              <TotalRow label="Hours" total={Math.round(totals.hours ?? 0)} thisYear={yearTotals ? Math.round(yearTotals.hours ?? 0) : undefined} />
            </View>
          ) : null}
        </View>
      }
      renderItem={({ item: l }) =>
        l.type === 'head' ? (
          <MonthBand title={l.title} inset={pad} />
        ) : (
          <TimelineRow w={l.watch} first={l.first} waiting={l.waiting} selected={twoPane && l.watch.id != null && selected === l.watch.id} onPress={() => open(l.watch)} />
        )
      }
      ListEmptyComponent={
        diary.isPending ? (
          <ActivityIndicator color={colors.textMuted} />
        ) : diary.isError ? (
          <Text variant="muted">Couldn&apos;t load your diary. Pull to try again.</Text>
        ) : (
          <EmptyPage
            heading="Your diary starts here"
            text="Every film and episode you log shows under the day you watched it."
            art="any"
            action={{ title: 'Log a film', onPress: () => router.push({ pathname: '/search', params: { mode: 'log' } }) }}
            leaving={first.leaving}
          />
        )
      }
      ListFooterComponent={diary.isFetchingNextPage ? <ActivityIndicator color={colors.textMuted} /> : undefined}
    />
    </MotionCells>
  );
  return (
    <ListDetail
      list={list}
      detail={selected ? <WatchView key={selected} id={String(selected)} embedded onDeleted={() => setSelected(null)} /> : null}
      placeholder={<Placeholder text="Pick a watch to see it here." />}
    />
  );
}

