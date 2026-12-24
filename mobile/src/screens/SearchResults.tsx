import { useQuery } from '@tanstack/react-query';
import { selectionHaptic } from '@/lib/haptics';
import { useState } from 'react';
import { ActivityIndicator, FlatList, type FlatListProps, Pressable, StyleSheet, View } from 'react-native';

import { unwrap } from '@/api/client';
import type { components } from '@/api/schema';
import { api } from '@/auth/session';
import { DrawnBookmark } from '@/components/Drawn';
import { EmptyPage } from '@/components/EmptyPage';
import { LoadError } from '@/components/LoadError';
import { PillFill } from '@/components/PillFill';
import { SaveLine } from '@/components/SaveLine';
import { Text } from '@/components/Text';
import { TitleRow } from '@/components/TitleRow';
import { TitleStateLine } from '@/components/TitleStateLine';
import { useMyTitle, useTitleSearch } from '@/data/queries';
import { offersWatchlist } from '@/data/title-state';
import { useTitleStates } from '@/data/use-title-state';
import { DiscoverRails } from '@/screens/DiscoverRails';
import { usePosterTag } from '@/layout/PosterTransition';
import { setWatchlist } from '@/lib/actions';
import { year } from '@/lib/format';
import { lookupQuery, parseShared } from '@/lib/share';
import { SKELETON_DELAY, useDelayed } from '@/lib/motion';
import { useOutbox } from '@/offline';
import { titleWrite } from '@/offline/writes';
import { useTheme } from '@/theme';

type Result = components['schemas']['TitleSearchResult'] & {
  /** From a pasted link or ID: only the kind and ID are known, the row looks the rest up. */
  linked?: boolean;
};

/**
 * Results for a search: a pasted link or ID is looked up, anything else is
 * a title search. Before anything is typed, the Discover rails. Each result
 * says where you stand with it ("Watched", "Watching · 3 of 30", "On your
 * watchlist"); one you haven't started has a bookmark to put it on the
 * watchlist (or take it off) without opening it. Shared by the Search sheet and iOS's
 * search tab.
 */
export function SearchResults({
  q,
  onPick,
  onClear,
  contentInsetAdjustmentBehavior,
  insetLeft = 0,
  insetRight = 0,
}: {
  q: string;
  onPick: (kind: 'movie' | 'tv', id: string, title?: string, poster?: string, tag?: string) => void;
  /** Empties the field, offered when nothing matches (iOS's system field has its own ✕). */
  onClear?: () => void;
  contentInsetAdjustmentBehavior?: FlatListProps<Result>['contentInsetAdjustmentBehavior'];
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
  const results: Result[] =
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
  const slow = useDelayed(busy && !answered, SKELETON_DELAY);
  const stateOf = useTitleStates();
  const items = useOutbox();

  return (
    <FlatList
      data={failed || showRails ? [] : results}
      keyExtractor={(r) => `${r.tmdb_kind}-${r.tmdb_id}`}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
      contentContainerStyle={{ paddingLeft: gutter.compact + insetLeft, paddingRight: gutter.compact + insetRight, paddingBottom: 32 }}
      ListHeaderComponent={
        <>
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
            <View style={{ opacity: slow ? DIM : 1 }}>
              <DiscoverRails onPick={onPick} />
            </View>
          ) : null}
        </>
      }
      ListEmptyComponent={
        // Only once a search has answered: not while it runs, fails or waits for typing.
        !busy && !failed && q.trim() && (ref ? lookup.isSuccess : search.isSuccess) ? (
          <EmptyPage
            heading={ref ? 'No title for this link' : 'No matches'}
            text={ref ? 'metareel couldn’t find the film or show it points to.' : `No titles match “${q.trim()}”.`}
            action={onClear ? { title: 'Clear the search', onPress: onClear } : undefined}
          />
        ) : undefined
      }
      renderItem={({ item: r }) => {
        const kind = r.tmdb_kind ?? 'movie';
        const id = r.tmdb_id ?? '';
        const state = stateOf(kind, id);
        const write = titleWrite(items, 'watchlist', kind, id);
        const row = (shown: Result) => (
          <TitleRow
            write={write}
            poster={shown.poster_path}
            title={shown.title ?? ''}
            kind={kind}
            tmdbId={id}
            sharedTag={tag('result', `${kind}-${id}`)}
            subtitle={
              <>
                <Text variant="muted">{[kind === 'tv' ? 'Series' : 'Film', year(shown.release_date)].filter(Boolean).join(' · ')}</Text>
                <TitleStateLine state={state} />
                <SaveLine item={write} />
              </>
            }
            onPress={() => onPick(kind, id, shown.title, shown.poster_path, tag('result', `${kind}-${id}`))}
            right={id && offersWatchlist(state) ? <WatchlistButton kind={kind} id={id} title={shown.title ?? ''} on={state.onWatchlist} saving={write?.status === 'pending'} /> : null}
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
function LinkedRow({ result, render }: { result: Result; render: (shown: Result) => React.ReactElement }) {
  const mine = useMyTitle(result.tmdb_kind ?? 'movie', result.tmdb_id ?? '');
  const t = mine.data?.title;
  return render(t?.title ? { ...result, title: t.title, poster_path: t.poster_path, release_date: t.release_date } : result);
}

/** Puts a result on the watchlist or takes it off: it fills at once, with a dashed edge until it's saved. */
function WatchlistButton({ kind, id, title, on, saving }: { kind: 'movie' | 'tv'; id: string; title: string; on: boolean; saving: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={() => {
        selectionHaptic();
        setWatchlist({ kind, id, title }, !on);
      }}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={on ? `Remove ${title} from your watchlist` : `Add ${title} to your watchlist`}
      accessibilityState={{ selected: on, busy: saving }}
      style={({ pressed }) => [styles.quick, { backgroundColor: colors.bgElevated, opacity: pressed ? 0.7 : 1 }]}
    >
      <PillFill on={on} color={colors.accentYours} radius={20} />
      <DrawnBookmark on={on} size={18} color={colors.textPrimary} onColor={colors.accentOn} />
      {saving ? <View style={[StyleSheet.absoluteFill, styles.saving, { borderColor: on ? colors.accentOn : colors.accentYours }]} /> : null}
    </Pressable>
  );
}

/** P10: old results while new ones are on their way, once that takes a while. */
const DIM = 0.45;

const styles = StyleSheet.create({
  quick: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  saving: { borderRadius: 20, borderWidth: 1.6, borderStyle: 'dashed', pointerEvents: 'none' },
  spinner: { position: 'absolute', top: 8, left: 0, right: 0, zIndex: 1, alignItems: 'center', pointerEvents: 'none' },
});
