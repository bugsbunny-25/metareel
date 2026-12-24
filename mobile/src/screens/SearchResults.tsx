import { useQuery } from '@tanstack/react-query';
import { selectionHaptic } from '@/lib/haptics';
import { type ReactNode, type Ref, useState } from 'react';
import { ActivityIndicator, FlatList, type FlatListProps, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { unwrap } from '@/api/client';
import type { components } from '@/api/schema';
import { api } from '@/auth/session';
import { BookmarkButton } from '@/components/BookmarkButton';
import { EmptyPage } from '@/components/EmptyPage';
import { LoadError } from '@/components/LoadError';
import { SaveLine } from '@/components/SaveLine';
import { CHROME_MAX_SCALE, Text } from '@/components/Text';
import { TickBox } from '@/components/TickBox';
import { TitleRow } from '@/components/TitleRow';
import { TitleStateLine } from '@/components/TitleStateLine';
import type { KindFilter } from '@/data/discover';
import { usePeopleSearch, useRefreshDiscover } from '@/data/discover-queries';
import { useList, useMyTitle, useTitleSearch } from '@/data/queries';
import { offersWatchlist } from '@/data/title-state';
import { useTitleStates } from '@/data/use-title-state';
import { DiscoverRails } from '@/screens/DiscoverRails';
import { usePosterTag } from '@/layout/PosterTransition';
import { openPerson, setInList } from '@/lib/actions';
import { year } from '@/lib/format';
import { lookupQuery, parseShared } from '@/lib/share';
import { SKELETON_DELAY, useDelayed } from '@/lib/motion';
import { usePullToRefresh } from '@/lib/refresh';
import { inListShown, listWrite, titleWrite, useOutbox } from '@/offline';
import { useTheme } from '@/theme';

import { Face } from './cast-parts';
import { MiniSegment } from './stats-parts';

export type SearchResult = components['schemas']['TitleSearchResult'] & {
  /** From a pasted link or ID: only the kind and ID are known, the row looks the rest up. */
  linked?: boolean;
};

/**
 * Results for a search: a pasted link or ID is looked up, anything else is
 * a title search. Before anything is typed, Discover (in its tab). Each result
 * says where you stand with it ("Watched", "Watching · 3 of 30", "On your
 * watchlist"); one you haven't started has a bookmark to put it on the
 * watchlist (or take it off) without opening it. In the tab, people come first in a
 * row. Shared by the search tab and the sheet that looks up a title to log or to list.
 */
export function SearchResults({
  q,
  onPick,
  onClear,
  list,
  discover,
  paddingTop,
  paddingBottom = 32,
  header,
  listRef,
  contentInsetAdjustmentBehavior,
  insetLeft = 0,
  insetRight = 0,
}: {
  q: string;
  onPick: (kind: 'movie' | 'tv', id: string, title?: string, poster?: string, tag?: string) => void;
  /** Empties the field, offered when nothing matches (iOS's system field has its own ✕). */
  onClear?: () => void;
  /** Picking a result puts it in this list, or takes it out, and stays here. */
  list?: { id: number; name: string };
  /** Before anything is typed, Discover; without it nothing: you came to look one thing up. */
  discover?: boolean;
  paddingTop?: number;
  paddingBottom?: number;
  /** Above everything, scrolling with it. */
  header?: ReactNode;
  listRef?: Ref<FlatList<SearchResult>>;
  contentInsetAdjustmentBehavior?: FlatListProps<SearchResult>['contentInsetAdjustmentBehavior'];
  insetLeft?: number;
  insetRight?: number;
}) {
  const { colors, gutter } = useTheme();
  const tag = usePosterTag();
  const parsed = parseShared(q);
  const ref = parsed && parsed.type !== 'search' ? parsed : null;
  const search = useTitleSearch(ref ? '' : q);
  const lookup = useQuery({
    queryKey: ['lookup', q],
    enabled: !!ref && ref.type !== 'tmdb',
    queryFn: async ({ signal }) => unwrap(await api.GET('/api/v1/titles/lookup', { params: { query: lookupQuery(ref!) }, signal })),
  });
  const results: SearchResult[] =
    ref?.type === 'tmdb'
      ? [{ tmdb_kind: ref.kind, tmdb_id: ref.id, title: `TMDB ${ref.kind} ${ref.id}`, linked: true }]
      : ref
        ? (lookup.data?.items ?? []).map((i) => ({ tmdb_kind: i.kind, tmdb_id: i.tmdb_id, title: `Found: ${i.kind} ${i.tmdb_id}`, linked: true }))
        : (search.data?.results ?? []);
  const busy = search.isFetching || lookup.isFetching;
  // Offline with nothing to show the query pauses rather than failing: say so too.
  const active = ref ? lookup : search;
  const answered = ref?.type === 'tmdb' || (!!active.data && !active.isPlaceholderData);
  const failed = ref?.type !== 'tmdb' && !answered && (active.isError || active.fetchStatus === 'paused');
  // Typing never leaves a blank page: the rails stay until the first results are in.
  const [rails, setRails] = useState(true);
  const showRails = !q.trim() || (rails && !answered && !failed);
  if (rails !== showRails) setRails(showRails);
  const [kind, setKind] = useState<KindFilter>('all');
  // How far down Discover has been, plus a screen: sections above that load.
  const [reach, setReach] = useState(useWindowDimensions().height);
  const people = usePeopleSearch(ref || list || !discover ? '' : q);
  const pull = usePullToRefresh(useRefreshDiscover());
  const slow = useDelayed(busy && !answered, SKELETON_DELAY);
  const stateOf = useTitleStates();
  const items = useOutbox();
  const inList = useList(list ? list.id : NaN).data?.titles;

  return (
    <FlatList
      ref={listRef}
      style={{ backgroundColor: colors.bgCanvas }}
      onScroll={
        showRails && discover
          ? ({ nativeEvent: { contentOffset, layoutMeasurement } }) => {
              const near = contentOffset.y + layoutMeasurement.height * 2;
              if (near > reach) setReach(near + layoutMeasurement.height / 2);
            }
          : undefined
      }
      scrollEventThrottle={100}
      refreshing={showRails && discover ? pull.refreshing : undefined}
      onRefresh={showRails && discover ? pull.onRefresh : undefined}
      data={failed || showRails ? [] : results}
      keyExtractor={(r) => `${r.tmdb_kind}-${r.tmdb_id}`}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
      contentContainerStyle={{ paddingLeft: gutter.compact + insetLeft, paddingRight: gutter.compact + insetRight, paddingTop, paddingBottom }}
      ListHeaderComponent={
        <>
          {header}
          {/* Over the list, not in it: it never pushes the results down. */}
          {slow ? (
            <View style={styles.spinner}>
              <ActivityIndicator accessibilityLabel="Searching" color={colors.textPrimary} />
            </View>
          ) : null}
          {failed ? (
            <LoadError
              message={ref ? "Couldn't look up this link. It needs a connection." : 'Search needs a connection.'}
              onRetry={() => (ref ? lookup.refetch() : search.refetch())}
            />
          ) : showRails ? (
            discover ? (
              <View style={{ opacity: slow ? DIM : 1, gap: 16, paddingTop: 12 }}>
                <MiniSegment options={KINDS} value={kind} onChange={setKind} />
                <DiscoverRails kind={kind} reach={reach} />
              </View>
            ) : null
          ) : people.data?.results?.length ? (
            <People people={people.data.results} />
          ) : null}
        </>
      }
      ListEmptyComponent={
        // Only once a search has answered: not while it runs, fails or waits for typing.
        !busy && !failed && q.trim() && !people.data?.results?.length && (ref ? lookup.isSuccess : search.isSuccess) ? (
          <EmptyPage
            heading={ref ? 'No title for this link' : 'No matches'}
            text={ref ? 'metareel couldn’t find the film or show it points to.' : `Nothing matches “${q.trim()}”.`}
            action={onClear ? { title: 'Clear the search', onPress: onClear } : undefined}
          />
        ) : undefined
      }
      renderItem={({ item: r }) => {
        const kind = r.tmdb_kind ?? 'movie';
        const id = r.tmdb_id ?? '';
        const state = stateOf(kind, id);
        const write = list ? listWrite(items, list.id, kind, id) : titleWrite(items, 'watchlist', kind, id);
        const inside = !!list && inListShown(items, list.id, kind, id, !!inList?.some((t) => t.tmdb_kind === kind && t.tmdb_id === id));
        const toggle = (shown: SearchResult) => {
          selectionHaptic();
          setInList(list!, { kind, id, title: shown.title, poster: shown.poster_path, release_date: shown.release_date }, !inside);
        };
        const row = (shown: SearchResult) => (
          <TitleRow
            write={write}
            poster={shown.poster_path}
            title={shown.title ?? ''}
            kind={kind}
            tmdbId={id}
            sharedTag={tag('result', `${kind}-${id}`)}
            subtitle={
              <>
                <Text variant="muted">{[kind === 'tv' ? 'Show' : 'Film', year(shown.release_date)].filter(Boolean).join(' · ')}</Text>
                <TitleStateLine state={state} />
                <SaveLine item={write} />
              </>
            }
            onPress={() => (list ? toggle(shown) : onPick(kind, id, shown.title, shown.poster_path, tag('result', `${kind}-${id}`)))}
            right={list ? <ListButton title={shown.title ?? ''} list={list.name} on={inside} saving={write?.status === 'pending'} onPress={() => toggle(shown)} /> : id && offersWatchlist(state) ? <BookmarkButton target={{ kind, id, title: shown.title ?? '', poster: shown.poster_path }} on={state.onWatchlist} /> : null}
          />
        );
        return <View style={{ opacity: slow ? DIM : 1 }}>{r.linked ? <LinkedRow result={r} render={row} /> : row(r)}</View>;
      }}
    />
  );
}

/**
 * A result from a pasted link: shows the title's own record (metareel's, or
 * TMDB's on demand) once it loads, the placeholder until then or if it fails.
 */
function LinkedRow({ result, render }: { result: SearchResult; render: (shown: SearchResult) => React.ReactElement }) {
  const mine = useMyTitle(result.tmdb_kind ?? 'movie', result.tmdb_id ?? '');
  const t = mine.data?.title;
  return render(t?.title ? { ...result, title: t.title, poster_path: t.poster_path, release_date: t.release_date } : result);
}

/** Puts a result in the list, or takes it out. */
function ListButton({ title, list, on, saving, onPress }: { title: string; list: string; on: boolean; saving: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={8} accessibilityRole="checkbox" accessibilityLabel={`${title} in ${list}`} accessibilityState={{ checked: on, busy: saving }} style={styles.quick}>
      <TickBox on={on} saving={saving} />
    </Pressable>
  );
}

const KINDS: [KindFilter, string][] = [
  ['all', 'Everything'],
  ['movie', 'Films'],
  ['tv', 'Shows'],
];

/** People of that name, as faces above the titles. */
function People({ people }: { people: { person_id?: number; name?: string; profile_path?: string | null; known_for?: string | null }[] }) {
  return (
    <FlatList
      horizontal
      data={people}
      keyExtractor={(p) => String(p.person_id)}
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={styles.people}
      contentContainerStyle={{ gap: 10 }}
      renderItem={({ item: p }) => (
        <Pressable onPress={() => openPerson(p.person_id!)} accessibilityRole="link" accessibilityLabel={[p.name, p.known_for].filter(Boolean).join(', ')} style={({ pressed }) => [styles.person, { opacity: pressed ? 0.75 : 1 }]}>
          <Face path={p.profile_path} name={p.name ?? ''} size={64} />
          <Text variant="caption" numberOfLines={2} maxFontSizeMultiplier={CHROME_MAX_SCALE} style={{ textAlign: 'center' }}>
            {p.name}
          </Text>
        </Pressable>
      )}
    />
  );
}

/** P10: old results while new ones are on their way, once that takes a while. */
const DIM = 0.45;

const styles = StyleSheet.create({
  quick: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  people: { marginTop: 8, marginBottom: 4 },
  person: { width: 76, alignItems: 'center', gap: 6 },
  spinner: { position: 'absolute', top: 8, left: 0, right: 0, zIndex: 1, alignItems: 'center', pointerEvents: 'none' },
});
