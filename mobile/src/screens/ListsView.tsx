import { router } from 'expo-router';
import { useRef } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';

import type { components } from '@/api/schema';
import { EmptyPage } from '@/components/EmptyPage';
import { Poster } from '@/components/Poster';
import { ProgressBar } from '@/components/ProgressBar';
import { RollCounts } from '@/components/Roll';
import { Text } from '@/components/Text';
import { countText } from '@/data/list-order';
import { useLists } from '@/data/queries';
import { MotionCell, MotionCells } from '@/layout/MotionCell';
import { tabBodyScroll } from '@/layout/TabbedRoot';
import { useTabBarSpace } from '@/layout/tab-bar-space';
import { useTabScrollToTop } from '@/layout/tab-scroll';
import { useFirstArrival } from '@/lib/first-arrival';
import { useWhileFocused } from '@/lib/follow';
import { useListChanges } from '@/lib/list-changes';
import { usePullToRefresh } from '@/lib/refresh';
import { useTheme } from '@/theme';

type List = components['schemas']['UserListSummary'];
type Card = { key: string; list: List };
const same = (a: Card, b: Card) => a.list === b.list;
const CARDS = { key: (c: Card) => c.key, same };

export const newList = () => router.push('/list-form');

/** You's Lists page: a card per list with its first posters and how much of it you've seen. The one changed last comes first. */
export function ListsView() {
  const { colors, gutter } = useTheme();
  const barSpace = useTabBarSpace();
  const ref = useRef<FlatList<Card>>(null);
  useTabScrollToTop('(you)', () => ref.current?.scrollToOffset({ offset: 0, animated: true }));
  const lists = useLists();
  const pull = usePullToRefresh(() => lists.refetch());
  // Made on the sheet over this page, or deleted on the list's own: it moves when you're back.
  const data = useWhileFocused(lists.data)?.lists;
  const { shown, motion } = useListChanges((data ?? []).map((list) => ({ key: String(list.id), list })), CARDS);
  const first = useFirstArrival(shown, !!data);
  const failed = !lists.data && (lists.isError || lists.fetchStatus === 'paused');
  return (
    <MotionCells value={first.arrived.size ? { ...motion, arrived: first.arrived } : motion}>
      <FlatList
        ref={ref}
        style={{ backgroundColor: colors.bgCanvas }}
        contentInsetAdjustmentBehavior={tabBodyScroll.contentInsetAdjustmentBehavior}
        contentContainerStyle={{ paddingTop: tabBodyScroll.paddingTop, paddingHorizontal: gutter.compact, paddingBottom: 32 + barSpace, width: '100%', maxWidth: 760, alignSelf: 'center' }}
        data={first.shown}
        keyExtractor={(c) => c.key}
        CellRendererComponent={MotionCell}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.textMuted} />}
        renderItem={({ item }) => <ListCard list={item.list} />}
        ListEmptyComponent={
          failed ? (
            <Text variant="muted">Couldn&apos;t load your lists. Pull to try again.</Text>
          ) : !data ? (
            <ActivityIndicator color={colors.textMuted} />
          ) : (
            <EmptyPage
              heading="Make a list"
              text="Films and shows in your own order: a series to get through, a holiday’s films, your favourites."
              art="any"
              action={{ title: 'New list', onPress: newList }}
              leaving={first.leaving}
            />
          )
        }
      />
    </MotionCells>
  );
}

function ListCard({ list: l }: { list: List }) {
  const { colors, radius } = useTheme();
  const text = l.title_count ? `${countText(l.title_count)} · ${l.seen_count} seen` : 'Nothing in it yet';
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/list/[id]', params: { id: String(l.id) } })}
      accessibilityRole="button"
      accessibilityLabel={`${l.name}, ${text}`}
      style={({ pressed }) => [styles.card, { backgroundColor: colors.bgSurface, borderRadius: radius.panel, opacity: pressed ? 0.8 : 1 }]}
    >
      <View style={styles.fan}>
        {l.posters.map((p, i) => (
          <View key={p} style={{ position: 'absolute', left: i * 26 }}>
            <Poster path={p} title={l.name} width={52} />
          </View>
        ))}
        {l.posters.length ? null : <Poster title={l.name} width={52} />}
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <Text variant="heading" numberOfLines={2}>
          {l.name}
        </Text>
        <RollCounts text={text} variant="muted" num />
        <View style={{ marginTop: 6 }}>
          <ProgressBar percent={l.title_count ? (l.seen_count / l.title_count) * 100 : 0} />
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 16, padding: 16, marginBottom: 14, borderCurve: 'continuous' },
  fan: { width: 104, height: 78 },
});
