import { router, Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, StyleSheet, useWindowDimensions, View } from 'react-native';
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';

import { ApiError } from '@/api/client';
import type { components } from '@/api/schema';
import { Button } from '@/components/Button';
import { EmptyPage } from '@/components/EmptyPage';
import { Icon } from '@/components/Icon';
import { LoadError } from '@/components/LoadError';
import { Poster } from '@/components/Poster';
import { ProgressBar } from '@/components/ProgressBar';
import { Roll, RollCounts } from '@/components/Roll';
import { Text } from '@/components/Text';
import { type FromList, openTitleMenu } from '@/components/TitleActions';
import { TitleStateLine } from '@/components/TitleStateLine';
import { wholeHours } from '@/data/collections';
import { LIST_SORTS, listSummary, type ListSort, moved, sortTitles } from '@/data/list-order';
import { deleteList, listError, listToWatchlist, orderList, updateList } from '@/data/lists';
import { useList } from '@/data/queries';
import type { TitleState } from '@/data/title-state';
import { useTitleStates } from '@/data/use-title-state';
import { DragHandle, DragList } from '@/layout/DragList';
import { MotionCells } from '@/layout/MotionCell';
import { usePosterTag } from '@/layout/PosterTransition';
import { useTabBarSpace } from '@/layout/tab-bar-space';
import { openTitle, setInList } from '@/lib/actions';
import { announce } from '@/lib/announce';
import { useWhileFocused } from '@/lib/follow';
import { runtimeText, year } from '@/lib/format';
import { errorHaptic } from '@/lib/haptics';
import { useListChanges } from '@/lib/list-changes';
import { ROLL_NUMBER } from '@/lib/motion';
import { usePullToRefresh } from '@/lib/refresh';
import { listTitlesShown, useOutbox } from '@/offline';
import { undo } from '@/offline/undo';
import { useTheme } from '@/theme';

type Title = components['schemas']['UserListTitle'];
type Row = { key: string; t: Title };
const ROWS = { key: (r: Row) => r.key, same: (a: Row, b: Row) => a.t === b.t, tail: true };
const keyOf = (t: Title) => `${t.tmdb_kind}:${t.tmdb_id}`;

const refused = (what: string, e: unknown) => {
  errorHaptic();
  Alert.alert(what, listError(e));
};

/**
 * One of your lists: its titles in your order. Hold a row's handle to move it; swipe a row away, or
 * long-press it, to take it out. Not seen leaves what is left to watch.
 */
export function ListView({ id }: { id: number }) {
  const { colors, gutter, radius } = useTheme();
  const barSpace = useTabBarSpace();
  const { fontScale } = useWindowDimensions();
  const q = useList(id);
  const list = q.data?.list;
  const items = useOutbox();
  const stateOf = useTitleStates();
  const pull = usePullToRefresh(() => q.refetch());
  const [unseen, setUnseen] = useState(false);
  const tag = usePosterTag();

  const titles = useWhileFocused(useKept(listTitlesShown(items, id, q.data?.titles ?? [])));
  // A film logged a moment ago counts as seen here too.
  const seen = (t: Title) => t.seen || (t.tmdb_kind === 'movie' && stateOf('movie', t.tmdb_id).watched);
  const wanted = (unseen ? titles.filter((t) => !seen(t)) : titles).map((t) => ({ key: keyOf(t), t }));
  const { shown, motion } = useListChanges(wanted, ROWS);
  const seenCount = titles.filter(seen).length;

  // Three lines of text, or the poster: whichever is taller at this text size.
  const rowHeight = Math.max(76, Math.round(16 + 56 * fontScale));

  const missing = q.error instanceof ApiError && q.error.status === 404;
  if (!list) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bgCanvas, padding: gutter.compact }}>
        {missing ? <Text variant="muted">This list isn&apos;t there any more.</Text> : q.isError || q.fetchStatus === 'paused' ? <LoadError message="Couldn't load this list. It needs a connection." busy={q.isFetching} onRetry={() => q.refetch()} /> : <ActivityIndicator color={colors.textMuted} />}
      </View>
    );
  }

  const order = (next: Title[]) => void orderList(id, next).catch((e) => refused("The new order wasn't saved", e));
  const move = (t: Title, by: number) => {
    const at = titles.findIndex((x) => keyOf(x) === keyOf(t));
    const next = moved(titles, at, at + by);
    if (next === titles) return;
    order(next);
    announce(`${t.title}, number ${at + by + 1} of ${titles.length}`);
  };
  const sortBy = (by: ListSort, label: string) =>
    Alert.alert(`Sort by ${label.toLowerCase()}?`, 'This changes the order of the list for good. The order it has now can’t be brought back.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sort', onPress: () => order(sortTitles(titles, by)) },
    ]);
  const toWatchlist = () =>
    listToWatchlist(id).then(
      (added) => {
        if (!added.length) return Alert.alert('Nothing to add', 'Everything here is on your watchlist already, or you’ve started it.');
        undo.offer(`Added ${added.length} ${added.length === 1 ? 'title' : 'titles'} to your watchlist`, null, () =>
          added.map((t) => ({ kind: 'watchlist', method: 'DELETE', path: `/api/v1/me/watchlist/${t.tmdb_kind}/${t.tmdb_id}`, label: 'Undo: add all to watchlist', meta: { kind: t.tmdb_kind, id: t.tmdb_id, on: false } })),
        );
        announce('Added to your watchlist. Undo is available.');
      },
      (e) => refused("Your watchlist didn't change", e),
    );
  const destroy = () =>
    Alert.alert(`Delete ${list.name}?`, 'The list goes for good. Your diary, ratings and watchlist aren’t touched.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete list',
        style: 'destructive',
        onPress: () => {
          deleteList(id).then(
            () => router.back(),
            (e) => refused("The list wasn't deleted", e),
          );
        },
      },
    ]);
  const numbers = () => void updateList(id, { numbered: !list.numbered }).catch((e) => refused("That wasn't saved", e));
  const add = () => router.push({ pathname: '/search', params: { list: String(id), listName: list.name } });

  return (
    <MotionCells value={motion}>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu icon={process.env.EXPO_OS === 'ios' ? 'ellipsis' : MORE} accessibilityLabel={`Options for ${list.name}`}>
          <Stack.Toolbar.MenuAction icon="pencil" onPress={() => router.push({ pathname: '/list-form', params: { id: String(id) } })}>
            Edit name and note
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="list.number" onPress={numbers}>
            {list.numbered ? 'Hide the numbers' : 'Show numbers'}
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.Menu title="Sort by" icon="arrow.up.arrow.down" hidden={titles.length < 2}>
            {LIST_SORTS.map(([v, label]) => (
              <Stack.Toolbar.MenuAction key={v} onPress={() => sortBy(v, label)}>
                {label}
              </Stack.Toolbar.MenuAction>
            ))}
          </Stack.Toolbar.Menu>
          <Stack.Toolbar.MenuAction icon="bookmark" hidden={!titles.length} onPress={() => void toWatchlist()}>
            Add all to watchlist
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="trash" destructive onPress={destroy}>
            Delete list
          </Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <DragList
        rows={[...shown]}
        rowHeight={rowHeight}
        onMove={(from, to) => order(moved(titles, from, to))}
        style={{ backgroundColor: colors.bgCanvas }}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingHorizontal: gutter.compact, paddingTop: 8, paddingBottom: 32 + barSpace, width: '100%', maxWidth: 760, alignSelf: 'center' }}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.textMuted} />}
        header={
          <View style={{ gap: 14, marginBottom: 14 }}>
            <Text variant="display" accessibilityRole="header">
              {list.name}
            </Text>
            {list.note ? <Text variant="muted">{list.note}</Text> : null}
            {titles.length ? (
              <>
                <RollCounts text={listSummary(titles.map((t) => ({ ...t, seen: seen(t) })), wholeHours)} variant="muted" num />
                <ProgressBar percent={(seenCount / titles.length) * 100} label={`${seenCount} of ${titles.length} seen`} />
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <Button title="Add titles" onPress={add} />
                  <Button
                    title="Not seen"
                    kind={unseen ? 'primary' : 'quiet'}
                    accessibilityState={{ selected: unseen }}
                    icon={<Icon name="filter" size={18} color={unseen ? colors.accentOn : colors.textPrimary} />}
                    onPress={() => setUnseen(!unseen)}
                  />
                </View>
              </>
            ) : null}
          </View>
        }
        renderItem={({ item, index }) => (
          <ListRow
            t={item.t}
            index={index}
            last={index === shown.length - 1}
            height={rowHeight}
            radius={radius.panel}
            number={list.numbered ? titles.findIndex((x) => keyOf(x) === item.key) + 1 : null}
            state={stateOf(item.t.tmdb_kind, item.t.tmdb_id)}
            movable={!unseen && shown.length > 1}
            from={{ id, name: list.name, position: titles.findIndex((x) => keyOf(x) === item.key) + 1 }}
            tag={tag('list', item.key)}
            onStep={(by) => move(item.t, by)}
          />
        )}
        ListEmptyComponent={
          titles.length ? (
            <EmptyPage heading="You’ve seen all of it" text="Every title in this list is in your diary." action={{ title: 'Show everything', onPress: () => setUnseen(false) }} />
          ) : (
            <EmptyPage heading="Nothing in it yet" text="Search for films and shows here, or pick “Add to a list” in any title’s menu." art="any" action={{ title: 'Add titles', onPress: add }} />
          )
        }
      />
    </MotionCells>
  );
}

const MORE = require('../../assets/icons/more.xml') as number;

/** The same array while its rows are the same, so a render of its own doesn't look like a change. */
function useKept(titles: Title[]): Title[] {
  const [kept, setKept] = useState(titles);
  const same = kept.length === titles.length && kept.every((t, i) => t === titles[i] || (t.added_at === titles[i].added_at && keyOf(t) === keyOf(titles[i]) && t.seen === titles[i].seen && t.watch_count === titles[i].watch_count && t.watched_episodes === titles[i].watched_episodes && t.title === titles[i].title));
  if (!same) setKept(titles);
  return same ? kept : titles;
}

function ListRow({
  t,
  index,
  last,
  height,
  radius,
  number,
  state,
  movable,
  from,
  tag,
  onStep,
}: {
  t: Title;
  index: number;
  last: boolean;
  height: number;
  radius: number;
  number: number | null;
  state: TitleState;
  movable: boolean;
  from: FromList;
  tag?: string;
  onStep: (by: number) => void;
}) {
  const { colors } = useTheme();
  const swipe = useRef<{ close: () => void } | null>(null);
  const target = { kind: t.tmdb_kind, id: t.tmdb_id, title: t.title ?? '', poster: t.poster_path };
  const film = t.tmdb_kind === 'movie';
  const facts = [film ? '' : 'Show', year(t.release_date), film ? runtimeText(t.runtime) : t.episodes_watched && t.aired_episodes ? `${t.watched_episodes} of ${t.aired_episodes}` : ''].filter(Boolean).join(' · ');
  const remove = () => setInList(from, target, false, from.position);
  useEffect(() => () => swipe.current?.close(), []);
  return (
    <Swipeable
      ref={swipe as never}
      friction={2}
      rightThreshold={60}
      overshootRight={false}
      onSwipeableOpen={remove}
      renderRightActions={() => (
        <View style={[styles.away, { backgroundColor: colors.deltaDown }]}>
          <Text variant="label" style={{ color: colors.bgCanvas }}>
            Remove
          </Text>
        </View>
      )}
      containerStyle={{ borderTopLeftRadius: index ? 0 : radius, borderTopRightRadius: index ? 0 : radius, borderBottomLeftRadius: last ? radius : 0, borderBottomRightRadius: last ? radius : 0 }}
    >
      <View style={[styles.row, { height, backgroundColor: colors.bgSurface }]}>
        <Pressable
          onPress={() => openTitle({ ...target, tag })}
          onLongPress={() => openTitleMenu(target, from)}
          accessibilityRole="button"
          accessibilityLabel={[number ? `${number}.` : '', t.title, facts, state.short].filter(Boolean).join(', ')}
          accessibilityActions={[...(movable ? STEPS : []), { name: 'remove', label: 'Remove from this list' }, { name: 'menu', label: 'More' }]}
          onAccessibilityAction={(e) => {
            const a = e.nativeEvent.actionName;
            if (a === 'up' || a === 'down') onStep(a === 'up' ? -1 : 1);
            if (a === 'remove') remove();
            if (a === 'menu') openTitleMenu(target, from);
          }}
          style={({ pressed }) => [styles.main, { opacity: pressed ? 0.75 : 1 }]}
        >
          {number ? <Roll text={String(number)} by={ROLL_NUMBER} variant="muted" num style={{ minWidth: 26, textAlign: 'center' }} /> : null}
          <Poster path={t.poster_path} title={t.title} width={40} sharedTag={tag} />
          <View style={{ flex: 1 }}>
            <Text variant="label" numberOfLines={1}>
              {t.title}
            </Text>
            <Text variant="muted" num numberOfLines={1}>
              {facts}
            </Text>
            {film || !t.episodes_watched || state.watched ? <TitleStateLine state={state} short /> : null}
          </View>
        </Pressable>
        {movable ? (
          <DragHandle index={index}>
            <View
              accessible
              accessibilityRole="adjustable"
              accessibilityLabel={`Move ${t.title}`}
              accessibilityValue={{ text: `number ${from.position}` }}
              accessibilityActions={[...STEPS, { name: 'increment' }, { name: 'decrement' }]}
              onAccessibilityAction={(e) => onStep(e.nativeEvent.actionName === 'up' || e.nativeEvent.actionName === 'increment' ? -1 : 1)}
              style={styles.handle}
            >
              <Icon name="drag" size={20} color={colors.textMuted} />
            </View>
          </DragHandle>
        ) : null}
      </View>
    </Swipeable>
  );
}

const STEPS = [
  { name: 'up', label: 'Move up' },
  { name: 'down', label: 'Move down' },
];

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingLeft: 14 },
  main: { flex: 1, height: '100%', flexDirection: 'row', alignItems: 'center', gap: 12 },
  handle: { width: 52, height: '100%', alignItems: 'center', justifyContent: 'center' },
  away: { width: '100%', alignItems: 'flex-end', justifyContent: 'center', paddingRight: 18 },
});
