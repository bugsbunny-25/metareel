import { router } from 'expo-router';
import { type PropsWithChildren, useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LayoutAnimationConfig } from 'react-native-reanimated';

import type { components } from '@/api/schema';
import { Button } from '@/components/Button';
import { CertificationBadge } from '@/components/CertificationBadge';
import { ConnectionNote } from '@/components/ConnectionNote';
import { Icon } from '@/components/Icon';
import { TickMark } from '@/components/Drawn';
import { PosterTile } from '@/components/Media';
import { Numeral } from '@/components/Numeral';
import { Poster } from '@/components/Poster';
import { Roll } from '@/components/Roll';
import { SaveLine } from '@/components/SaveLine';
import { Settle, Skeleton, SkeletonGroup } from '@/components/Skeleton';
import { RatingLogo } from '@/components/RatingLogo';
import { ScopePicker } from '@/components/ScopePicker';
import { Panel, Screen } from '@/components/Screen';
import { Stale } from '@/components/Stale';
import { CHROME_MAX_SCALE, Text } from '@/components/Text';
import { TitleRow } from '@/components/TitleRow';
import { useDiary, useInCinemas, usePreferences, useShowQueue, useTop10, useTrending } from '@/data/queries';
import { changeText, type LibraryState, libraryMark, movement, providerName, useLibrary, useScope } from '@/data/scope';
import { savedText, showRules, tickOf } from '@/data/show-follow';
import { usePosterTag } from '@/layout/PosterTransition';
import { useWindowClass } from '@/layout/window-class';
import { markEpisode, openEpisode, openLog, openTitle, titleHref } from '@/lib/actions';
import { episodeCode, starText, tmdbKind } from '@/lib/format';
import { type Phase, useFollow, useWhileFocused } from '@/lib/follow';
import { arriving, duration, leaving, reflow, reflowAfterLeave, useReduceMotion } from '@/lib/motion';
import { usePullToRefresh } from '@/lib/refresh';
import { rowFocusRef } from '@/lib/row-focus';
import { useTheme } from '@/theme';
import { nowShowingProps, stopNowShowing, useNowShowing } from '@/nowshowing';
import { episodeWrite, useOutbox } from '@/offline';
import { useSaveState } from '@/offline/save-state';

type Show = components['schemas']['ShowQueueItem'];
type ChartItem = components['schemas']['Top10Result'];

const RULES = showRules('tonight ');

/** Tonight: log a film, what to watch next, today's Top 10, your last logs. */
export default function Tonight() {
  const { colors } = useTheme();
  const prefs = usePreferences();
  const { country, provider } = useScope({ country: prefs.data?.country, provider: prefs.data?.provider });
  const top10 = useTop10(country, provider);
  const top10tv = useTop10(country, provider, 'tv-shows');
  const trending = useTrending();
  const cinemas = useInCinemas(country);
  const yours = useLibrary().data;
  const [picking, setPicking] = useState(false);
  const queue = useShowQueue();
  const diary = useDiary(5);
  const pull = usePullToRefresh(() =>
    Promise.all([queue.refetch(), top10.refetch(), top10tv.refetch(), diary.refetch(), trending.refetch(), cinemas.refetch()]),
  );
  const recent = useWhileFocused(diary.data)?.pages[0]?.watches?.slice(0, 5) ?? [];
  const reduced = useReduceMotion();
  const inProgress = useMemo(
    () => (queue.data?.shows ?? []).filter((s) => (s.stage === 'watching' || (s.stage === 'new_episodes' && !!s.watched_episodes)) && s.next_episode),
    [queue.data],
  );
  // As it's drawn: a ticked show moves on, or leaves, once its tick has been seen.
  const follow = useFollow(inProgress, useOutbox(), RULES);
  const watching = follow.shown.slice(0, 4);
  // While a row leaves, what is below it slides up instead of jumping.
  const slide = follow.moving ? (follow.leaving.size ? reflowAfterLeave : reflow) : undefined;

  return (
    <Screen
      title="Tonight"
      tab="(home)"
      refreshing={pull.refreshing}
      onRefresh={pull.onRefresh}
    >
      <ConnectionNote />
      <NowShowingCard />
      <Button title="Log a film" onPress={() => router.push({ pathname: '/search', params: { mode: 'log' } })} />

      {watching.length ? (
        <Panel title="Up next" layout={slide}>
          {watching.map((s) => {
            const key = RULES.key(s);
            return (
              <Animated.View key={key} layout={slide} entering={follow.moving ? arriving(reduced) : undefined} exiting={follow.leaving.has(key) ? leaving(reduced) : undefined}>
                <UpNextRow show={s} phase={follow.phase(key)} />
              </Animated.View>
            );
          })}
        </Panel>
      ) : null}

      <Slide layout={slide}>
      <ListRail title="Trending" hint="Today on TMDB" items={trending.data?.items} loading={trending.isPending} />
      <ListRail title="In cinemas" hint={`Now playing in ${country}`} items={cinemas.data?.items} loading={cinemas.isPending} />
      </Slide>

      <Slide layout={slide}>
      <View style={{ gap: 8 }}>
        <Pressable
          onPress={() => setPicking((p) => !p)}
          accessibilityRole="button"
          accessibilityState={{ expanded: picking }}
          accessibilityHint="Choose the country and service"
          style={styles.scopeHead}
        >
          <Text variant="heading">Top 10 films</Text>
          <View style={[styles.scopePill, { backgroundColor: colors.bgElevated }]}>
            <Text variant="label" style={{ fontSize: 13 }}>
              {providerName(provider)} · {country} ▾
            </Text>
          </View>
        </Pressable>
        {/* Fades in and out (layout animations follow the system's Reduce Motion setting). */}
        {picking ? (
          <Animated.View entering={FadeIn.duration(duration.base)} exiting={FadeOut.duration(duration.fast)}>
            <ScopePicker country={country} provider={provider} />
          </Animated.View>
        ) : null}
        <ChartRail query={top10} yours={yours} empty="No film chart for this service today." />
        <ViewAll label="All of today's Top 10 films" onPress={() => router.push({ pathname: '/charts', params: { cat: 'movies' } })} />
      </View>

      <View style={{ gap: 8 }}>
        <Text variant="heading">Top 10 shows</Text>
        <ChartRail query={top10tv} yours={yours} empty="No show chart for this service today." />
        <ViewAll label="All of today's Top 10 shows" onPress={() => router.push({ pathname: '/charts', params: { cat: 'tv-shows' } })} />
      </View>

      </Slide>

      {recent.length ? (
        // A new log opens its own space at the top; the rows below make room.
        <LayoutAnimationConfig skipEntering>
          <Panel title="Recently logged" layout={slide}>
          {recent.map((w) => (
            <Animated.View key={w.id} layout={reflow} entering={arriving(reduced)}>
            <TitleRow
              poster={w.poster_path}
              title={w.title ?? ''}
              subtitle={
                <Text variant="muted" numberOfLines={1}>
                  {w.subject_kind === 'episode' ? `${episodeCode(w.season_number, w.episode_number)}  ` : ''}
                  <Text variant="muted" style={{ color: colors.accentYours }}>
                    {starText(w.rating)}
                  </Text>
                </Text>
              }
              onPress={() => router.push({ pathname: '/watch/[id]', params: { id: String(w.id) } })}
            />
            </Animated.View>
          ))}
          </Panel>
        </LayoutAnimationConfig>
      ) : null}
    </Screen>
  );
}

/** A block of the page that slides when a row above it leaves. */
function Slide({ layout, children }: PropsWithChildren<{ layout: typeof reflow | undefined }>) {
  return (
    <Animated.View layout={layout} style={{ gap: 16 }}>
      {children}
    </Animated.View>
  );
}

type ListItem = components['schemas']['TitleListResponse']['items'][number];

/** A row of posters from a TMDB list (trending, in cinemas), with the Top 10 badge where it applies. */
function ListRail({ title, hint, items, loading }: { title: string; hint: string; items?: ListItem[]; loading: boolean }) {
  const tag = usePosterTag();
  if (!loading && !items?.length) return null;
  return (
    <View style={{ gap: 8 }}>
      <View style={styles.railHead}>
        <Text variant="heading">{title}</Text>
        <Text variant="caption">{hint}</Text>
      </View>
      <Settle
        loading={loading}
        skeleton={
        <SkeletonGroup style={{ flexDirection: 'row', gap: 12, paddingBottom: 4, overflow: 'hidden' }}>
          {[0, 1, 2, 3, 4].map((i) => (
            <View key={i} style={{ width: 112, gap: 4 }}>
              <Skeleton width={112} height={168} radius={12} />
              <Skeleton width={70} height={14} radius={4} />
            </View>
          ))}
        </SkeletonGroup>
        }
      >
        <FlatList
          horizontal
          data={items}
          keyExtractor={(i) => `${i.tmdb_kind}-${i.tmdb_id}`}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 12, paddingBottom: 4 }}
          renderItem={({ item }) => (
            <View style={{ width: 112, gap: 4 }}>
              <PosterTile
                width={112}
                poster={item.poster_path}
                title={item.title}
                kind={item.tmdb_kind}
                tmdbId={item.tmdb_id}
                sharedTag={tag(title, `${item.tmdb_kind}-${item.tmdb_id}`)}
                href={titleHref({
                  kind: item.tmdb_kind,
                  id: item.tmdb_id,
                  title: item.title,
                  poster: item.poster_path,
                  tag: tag(title, `${item.tmdb_kind}-${item.tmdb_id}`),
                })}
              />
              {/* Capped like the title above: the tile is a fixed width. */}
              <View style={styles.railMeta}>
                <Text variant="caption" num maxFontSizeMultiplier={CHROME_MAX_SCALE}>
                  {/* Shows say how many seasons; In cinemas adds the rating there (badge), when metareel knows the title. */}
                  {[
                    item.tmdb_kind === 'tv' ? (item.season_count ? `${item.season_count} ${item.season_count === 1 ? 'season' : 'seasons'}` : 'Series') : 'Film',
                    (item.release_date ?? '').slice(0, 4),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
                {item.certification ? <CertificationBadge rating={item.certification} /> : null}
                {item.vote_count >= 20 ? (
                  <>
                    <RatingLogo source="tmdb" height={11} />
                    <Text variant="caption" num maxFontSizeMultiplier={CHROME_MAX_SCALE}>
                      {item.vote_average.toFixed(1)}
                    </Text>
                  </>
                ) : null}
              </View>
            </View>
          )}
        />
      </Settle>
    </View>
  );
}

/** "View all", right-aligned under a rail. */
function ViewAll({ label, onPress }: { label: string; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="link" accessibilityLabel={label} hitSlop={8} style={styles.viewAll}>
      {/* One line: Android otherwise can wrap "all" to a clipped second line. */}
      <Text variant="label" numberOfLines={1} style={{ color: colors.accentYours }}>
        View all
      </Text>
      <Icon name="chevron" size={16} color={colors.accentYours} />
    </Pressable>
  );
}

/** One Top 10 as a horizontal rail of numbered posters. */
function ChartRail({ query, yours, empty }: { query: ReturnType<typeof useTop10>; yours?: Map<string, LibraryState>; empty: string }) {
  const items = query.data?.items ?? [];
  return (
    <Settle loading={query.isPending} skeleton={<ChartRailSkeleton />}>
      {items.length ? <ChartTiles query={query} items={items} yours={yours} /> : <Text variant="muted">{empty}</Text>}
    </Settle>
  );
}

function ChartTiles({ query, items, yours }: { query: ReturnType<typeof useTop10>; items: NonNullable<NonNullable<ReturnType<typeof useTop10>['data']>['items']>; yours?: Map<string, LibraryState> }) {
  return (
    <Stale stale={query.isPlaceholderData}>
    <FlatList
      horizontal
      data={items}
      keyExtractor={(i) => `${i.rank}-${i.slug}`}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 4, paddingTop: 6, paddingBottom: 12 }}
      renderItem={({ item }) => <ChartTile item={item} state={item.tmdb_id ? yours?.get(`${tmdbKind(item.kind)}:${item.tmdb_id}`) : undefined} />}
    />
    </Stale>
  );
}

/** A chart rail while it loads: poster-sized blocks where the numbered posters will be. */
function ChartRailSkeleton() {
  const wide = useWindowClass() !== 'compact';
  // A tile is its numeral (overlapped by 18 by the poster) plus a 92 pt poster.
  return (
    <SkeletonGroup style={{ flexDirection: 'row', gap: 4, paddingTop: 6, paddingBottom: 12, overflow: 'hidden' }}>
      {[0, 1, 2, 3].map((i) => (
        <View key={i} style={[styles.tile, { paddingLeft: (wide ? 150 : 124) * 0.6 }]}>
          <Skeleton width={92} height={138} />
        </View>
      ))}
    </SkeletonGroup>
  );
}

/**
 * One chart entry, drawn like the web's Home rail: a large outlined numeral
 * (Source Sans ExtraBold, stroked in the border colour, filled with the
 * canvas) with the poster overlapping it, and your titles marked by an
 * orange badge on the poster.
 */
function ChartTile({ item, state }: { item: ChartItem; state?: LibraryState }) {
  const { colors } = useTheme();
  const wide = useWindowClass() !== 'compact';
  const mark = libraryMark(state);
  const tag = usePosterTag()(`top10-${item.kind}`, item.tmdb_id);
  const m = movement(item);
  return (
    <Pressable
      onPress={() => item.tmdb_id && openTitle({ kind: tmdbKind(item.kind), id: item.tmdb_id, title: item.name, poster: item.poster_path, tag })}
      disabled={!item.tmdb_id}
      accessibilityRole="button"
      accessibilityLabel={`Number ${item.rank}: ${item.name}${
        state?.status === 'watchlist' ? ', on your watchlist' : (state?.watch_count ?? 0) > 0 ? ', watched' : mark ? ', in your library' : ''
      }, ${changeText(m)}`}
      style={styles.tile}
    >
      <Numeral value={item.rank} size={wide ? 150 : 124} overlap={18} />
      <View style={styles.tilePoster}>
        <Poster path={item.poster_path} title={item.name} width={92} sharedTag={tag} />
        {mark ? (
          <View style={[styles.mark, { backgroundColor: colors.accentYours }]}>
            <Icon name={mark} size={12} color={colors.bgCanvas} />
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tick: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  railHead: { flexDirection: 'row', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' },
  railMeta: { flexDirection: 'row', alignItems: 'center', gap: 4, flexWrap: 'wrap' },
  viewAll: { flexDirection: 'row', alignItems: 'center', gap: 2, alignSelf: 'flex-end', minHeight: 32 },
  tile: { flexDirection: 'row', alignItems: 'flex-end' },
  tilePoster: { zIndex: 1 },
  mark: { position: 'absolute', top: 6, right: 6, width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  scopeHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  scopePill: { minHeight: 32, paddingHorizontal: 12, borderRadius: 16, justifyContent: 'center' },
});

/**
 * A show in Up next. Ticked, its tick draws at once; the row moves on to the
 * next episode, or says "All caught up", once the server has it.
 */
function UpNextRow({ show: s, phase }: { show: Show; phase?: Phase }) {
  const { colors } = useTheme();
  const id = s.tmdb_id ?? '';
  const ep = s.next_episode!;
  const season = ep.season_number ?? 0;
  const episode = ep.episode_number ?? 1;
  const code = episodeCode(season, episode);
  const write = episodeWrite(useOutbox(), id, season, episode);
  const save = useSaveState(write);
  const tick = tickOf(save, phase);
  const off = tick !== 'idle';
  const line = phase === 'done' ? 'All caught up' : off ? savedText(save, tick, `Watched ${code}`) : `${code}${ep.name ? ` · ${ep.name}` : ''}`;
  return (
    <TitleRow
      poster={s.poster_path}
      title={s.title ?? ''}
      kind="tv"
      tmdbId={id}
      subtitle={!off && save === 'failed' ? <SaveLine item={write} /> : <Roll text={line} variant="muted" numberOfLines={2} />}
      prefetch={false}
      write={phase ? undefined : write}
      onPress={() => openEpisode(id, season, episode)}
      right={
        <Pressable
          ref={rowFocusRef(RULES.key(s))}
          onPress={() => markEpisode(id, s.title ?? '', season, episode)}
          disabled={off}
          accessibilityRole="button"
          accessibilityLabel={`Mark ${code} watched`}
          accessibilityState={{ busy: tick === 'saving', disabled: off }}
          hitSlop={8}
          style={({ pressed }) => [styles.tick, { opacity: pressed ? 0.6 : 1 }]}
        >
          <TickMark state={tick} size={28} idle={<Icon name="check-circle" size={28} color={colors.textMuted} />} />
        </Pressable>
      }
    />
  );
}

/** The film you're watching right now, with Log it and Stop. */
function NowShowingCard() {
  const s = useNowShowing();
  const tag = usePosterTag()('now-showing', s?.id);
  if (!s) return null;
  const p = nowShowingProps(s);
  return (
    <Panel title="Now showing">
      <TitleRow
        poster={s.poster}
        title={s.title}
        sharedTag={tag}
        subtitle={[s.venue, p.startLabel, p.endLabel].filter(Boolean).join(' · ')}
        onPress={() => openTitle({ kind: s.kind, id: s.id, title: s.title, poster: s.poster, tag })}
      />
      <Button title="Log it" onPress={() => openLog({ kind: s.kind, id: s.id, title: s.title, poster: s.poster })} />
      <Button kind="quiet" title="Stop" onPress={() => void stopNowShowing()} />
    </Panel>
  );
}
