import { useMutation } from '@tanstack/react-query';

import { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { unwrap } from '@/api/client';
import { api } from '@/auth/session';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { TickMark, type TickState } from '@/components/Drawn';
import { Icon } from '@/components/Icon';
import { LoadError } from '@/components/LoadError';
import { MoreButton } from '@/components/MoreButton';
import { Roll, RollCounts } from '@/components/Roll';
import { SaveLine } from '@/components/SaveLine';
import { SeasonMap } from '@/components/SeasonMap';
import { Settle, Skeleton, SkeletonGroup } from '@/components/Skeleton';
import { Panel } from '@/components/Screen';
import { Text } from '@/components/Text';
import { TitleStateLine } from '@/components/TitleStateLine';
import { WatchlistButton } from '@/components/WatchlistButton';
import { gapBefore, offersGap } from '@/data/ahead';
import { localDay } from '@/data/collections';
import { seasonSquares } from '@/data/season-map';
import { useMyTitle, usePreferences, useShow, useTitleOverview } from '@/data/queries';
import { savedText } from '@/data/show-follow';
import { episodeName, type Hides } from '@/data/spoilers';
import { useHides } from '@/data/use-hides';
import { offersWatchlist, titleState } from '@/data/title-state';
import { offerRelog, markEpisode, openEpisode, openLog } from '@/lib/actions';
import { episodeCode, shortDay, year } from '@/lib/format';
import { heroArt } from '@/lib/hero-art';
import { duration, easeOut, useReduceMotion } from '@/lib/motion';
import { episodeQueued, episodeWrite, titleWrite, useOutbox } from '@/offline';
import { undo } from '@/offline/undo';
import { useSaveState } from '@/offline/save-state';
import { queryClient } from '@/query/client';
import { useTheme } from '@/theme';

import { Top10Graph } from '@/components/Top10Graph';

import { ArtworkPage, useArtworkPage } from './artwork-page';
import { CastAndCrew } from './cast-parts';
import { About, Charting, Hero, HeroSkeleton, Scores, WhereToWatch } from './title-parts';

/**
 * A show: the same hero, scores, where to watch, charts and facts as a
 * film's page, plus your progress, season tabs and episodes to tick.
 */
export function ShowView({
  id,
  embedded,
  initialTitle,
  initialPoster,
  onOpenEpisode,
  sharedTag,
}: {
  id: string;
  embedded?: boolean;
  initialTitle?: string;
  initialPoster?: string | null;
  /** Beside a list: show an episode in the same pane instead of pushing it. */
  onOpenEpisode?: (season: number, episode: number) => void;
  /** The tag of the poster that opened the page. */
  sharedTag?: string;
}) {
  const page = useArtworkPage(embedded);
  const show = useShow(id);
  const outboxItems = useOutbox();
  const yours = titleState('tv', id, show.data?.state, outboxItems, show.data?.progress);
  const seasons = (show.data?.seasons ?? []).filter((s) => (s.season_number ?? 0) > 0 || (show.data?.seasons ?? []).length === 1);
  const [picked, setPicked] = useState<number | null>(null);
  const current = picked ?? firstUnfinished(seasons) ?? seasons[0]?.season_number ?? 1;
  const season = seasons.find((s) => s.season_number === current);
  const failed = !show.data && (show.isError || show.fetchStatus === 'paused');
  const hero = !!show.data || (!failed && !!(initialTitle || initialPoster));
  const title = show.data?.title?.title ?? initialTitle ?? '';
  const today = localDay(); // the device's day: tomorrow's episode isn't aired yet at 8 pm west of UTC
  const prefs = usePreferences();
  const country = prefs.data?.country;
  const overview = useTitleOverview('tv', id, country);
  const mine = useMyTitle('tv', id);
  const m = overview.data?.metadata;
  const art = heroArt(overview, show.data?.title?.backdrop_path || mine.data?.title?.backdrop_path, mine);
  const poster = m?.poster_path ?? show.data?.title?.poster_path ?? initialPoster;
  const first = year(m?.release_date ?? show.data?.title?.release_date);
  const last = m?.status === 'Ended' || m?.status === 'Canceled' ? year(m.last_air_date) : '';
  const years = !first || first === last ? first : `${first}–${last}`;
  const heroFacts = [years, m?.number_of_seasons ? `${m.number_of_seasons} ${m.number_of_seasons === 1 ? 'season' : 'seasons'}` : '']
    .filter(Boolean)
    .join(' · ');
  const isQueued = (s: number, e: number) => episodeQueued(outboxItems, id, s, e);
  // The first aired episode not seen yet, for "Log S01 E02"; one just ticked counts as seen.
  const next = seasons.flatMap((s) => s.episodes ?? []).find((e) => (e.season_number ?? 0) > 0 && !(e.watch_count ?? 0) && !!e.air_date && e.air_date <= today && !isQueued(e.season_number!, e.episode_number!));
  // The bar counts a tick at once, the numbers when it's saved. A bulk mark waits for the reply.
  const aired = show.data?.progress?.aired_episodes ?? 0;
  const ticking = seasons
    .flatMap((s) => s.episodes ?? [])
    .filter((e) => (e.season_number ?? 0) > 0 && !(e.watch_count ?? 0) && outboxItems.some((i) => i.meta?.scope === 'episode' && episodeQueued([i], id, e.season_number, e.episode_number))).length;
  const percent = ticking && aired ? (((show.data?.progress?.watched_episodes ?? 0) + ticking) / aired) * 100 : (show.data?.progress?.percent ?? 0);

  // Unticked episodes before the one ticked, which the floating line then offers to tick too.
  const gapFor = (s: number, e: number) => (offersGap(id) ? gapBefore(seasons, s, e, today).filter((x) => !isQueued(x.season_number!, x.episode_number!)) : []);
  const hides = useHides();

  const unmark = useMutation({
    mutationFn: async (e: { season: number; episode: number; count: number }) => {
      // The one watch is read first, so Undo can log it again.
      const page = e.count === 1 ? unwrap(await api.GET('/api/v1/me/shows/{id}/episodes/{season}/{episode}', { params: { path: { id, season: e.season, episode: e.episode } } })) : null;
      unwrap(
        await api.DELETE('/api/v1/me/shows/{id}/watched', {
          params: { path: { id }, query: { scope: 'episode', season: e.season, episode: e.episode } },
        }),
      );
      return page?.watches?.length === 1 ? page.watches[0] : null;
    },
    onSuccess: (watch, e) => {
      void queryClient.invalidateQueries();
      if (watch) offerRelog(`${title} ${episodeCode(e.season, e.episode)} unmarked`, watch, title, poster);
      else undo.dismiss();
    },
    onError: () => Alert.alert("Couldn't unmark", 'Unmarking needs a connection. Try again when you are online.'),
  });

  const confirmUpTo = (s: number, e: number) =>
    Alert.alert(`Mark up to ${episodeCode(s, e)}?`, 'Every aired episode before it is marked watched too.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Mark', onPress: () => markEpisode(id, title, s, e, 'up_to') },
    ]);

  return (
    <ArtworkPage page={page} title={title} art={hero && art !== null}>
      {failed ? <LoadError message="Couldn't load this show. It needs a connection." busy={show.isFetching} onRetry={() => show.refetch()} /> : null}
      {/* One Hero from the first frame on: a remount when the show loads would end the poster's move. */}
      {hero ? (
        <Hero
          art={art}
          bleed={page.bleed}
          above={page.above}
          bar={page.bar}
          scroll={page.scroll}
          onShown={page.onShown}
          kind="tv"
          tmdbId={id}
          sharedTag={sharedTag}
          poster={poster}
          title={title}
          tint={mine.data?.title?.poster_color}
          facts={heroFacts}
          lines={[m?.networks?.[0] ?? '', (m?.genres ?? []).slice(0, 3).join(', ')]}
          logo={m?.logo_path}
          certification={country ? m?.certifications?.[country] : undefined}
          status={
            show.data ? (
              <>
                {yours.started ? null : (
                  <RollCounts variant="muted" num text={`${show.data.progress?.watched_episodes ?? 0} of ${aired} aired episodes`} />
                )}
                <TitleStateLine state={yours} />
                <Progress percent={percent} />
              </>
            ) : null
          }
        >
          {show.data ? (
            <>
              <MoreButton target={{ kind: 'tv', id, title, poster }} state={yours}>
                {next ? (
                  <Button
                    grow
                    title={`Log ${episodeCode(next.season_number, next.episode_number)}`}
                    onPress={() => openLog({ kind: 'tv', id, title, poster, season: next.season_number, episode: next.episode_number })}
                  />
                ) : null}
                {offersWatchlist(yours) && !yours.watched ? <WatchlistButton target={{ kind: 'tv', id, title }} on={yours.onWatchlist} /> : null}
              </MoreButton>
              <SaveLine item={titleWrite(outboxItems, 'watchlist', 'tv', id)} reason />
            </>
          ) : null}
        </Hero>
      ) : null}
      {failed ? null : (
        <Settle
          loading={!show.data}
          style={{ gap: 16 }}
          skeleton={
        <SkeletonGroup testID="show-loading" style={{ gap: 16 }}>
          {show.data || initialTitle || initialPoster ? null : <HeroSkeleton above={page.above - page.bar} />}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Skeleton width={96} height={36} radius={18} />
            <Skeleton width={96} height={36} radius={18} />
          </View>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} width="100%" height={56} radius={12} />
          ))}
        </SkeletonGroup>
          }
        >
          <Scores overview={overview.data} />
          <Top10Graph kind="tv" id={id} />
          <SeasonMap
            current={current}
            onPick={setPicked}
            seasons={seasons.map((s) => ({
              season: s.season_number ?? 0,
              // Like the bar: a tick counts at once, "up to here" when the reply is in.
              squares: seasonSquares(s.episodes ?? [], {
                today,
                next,
                ticked: (e) => outboxItems.some((i) => i.meta?.scope !== 'up_to' && episodeQueued([i], id, e.season_number, e.episode_number)),
              }),
            }))}
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {seasons.map((s) => (
              <Chip
                key={s.season_number}
                label={`Season ${s.season_number}`}
                selected={s.season_number === current}
                onPress={() => setPicked(s.season_number!)}
              />
            ))}
          </ScrollView>
          {/* Picking another season fades its episodes in (not the first season shown);
              layout animations follow the system's Reduce Motion setting. */}
          {season?.episodes?.length ? (
            <Animated.View key={current} testID="episodes" entering={picked === null ? undefined : FadeIn.duration(duration.base)}>
            <Panel>
              {(season.episodes ?? []).map((e) => (
                <EpisodeLine
                  key={e.episode_number}
                  show={id}
                  episode={e}
                  today={today}
                  onOpen={() => (onOpenEpisode ? onOpenEpisode(e.season_number!, e.episode_number!) : openEpisode(id, e.season_number!, e.episode_number!))}
                  onUpTo={() => confirmUpTo(e.season_number!, e.episode_number!)}
                  hides={hides}
                  onMark={() => markEpisode(id, title, e.season_number!, e.episode_number!, 'episode', gapFor(e.season_number!, e.episode_number!))}
                  onUnmark={() => unmark.mutate({ season: e.season_number!, episode: e.episode_number!, count: e.watch_count ?? 0 })}
                />
              ))}
            </Panel>
            </Animated.View>
          ) : (
            <Text variant="muted">No episodes listed yet.</Text>
          )}
          <WhereToWatch overview={overview.data} country={country} kind={'tv'} id={id} />
          <CastAndCrew kind="tv" id={id} />
          <Charting overview={overview.data} />
          <About metadata={overview.data?.metadata} kind="tv" />
        </Settle>
      )}
    </ArtworkPage>
  );
}

type Episode = NonNullable<NonNullable<NonNullable<ReturnType<typeof useShow>['data']>['seasons']>[number]['episodes']>[number];

/**
 * One episode with its tick. Ticked, the tick draws at once in a dashed ring
 * and the date reads "Watched just now"; marking up to here waits for the
 * reply, then every tick it covers draws together.
 */
function EpisodeLine({
  show,
  episode: e,
  today,
  hides,
  onOpen,
  onUpTo,
  onMark,
  onUnmark,
}: {
  show: string;
  episode: Episode;
  today: string;
  hides: Hides;
  onOpen: () => void;
  onUpTo: () => void;
  onMark: () => void;
  onUnmark: () => void;
}) {
  const { colors } = useTheme();
  const write = episodeWrite(useOutbox(), show, e.season_number, e.episode_number);
  const save = useSaveState(write);
  const watched = (e.watch_count ?? 0) > 0;
  const pending = save === 'saving' || save === 'waiting';
  const bulk = write?.meta?.scope === 'up_to';
  const failed = save === 'failed' && !watched;
  const aired = !!e.air_date && e.air_date <= today;
  // Marked while this page is open: says so instead of the air date. Not one
  // that "up to here" also covers but was watched before.
  const [justNow, setJustNow] = useState(false);
  if (pending && !watched && !justNow) setJustNow(true);
  if (failed && justNow) setJustNow(false);
  const state: TickState = watched ? 'saved' : pending ? (bulk ? 'queued' : 'saving') : 'idle';
  const code = episodeCode(e.season_number, e.episode_number);
  const line =
    justNow && (watched || (pending && !bulk)) ? (watched || save !== 'waiting' ? 'Watched just now' : savedText(save, 'saving')) : aired ? shortDay(e.air_date!) : e.air_date ? `Airs ${shortDay(e.air_date)}` : 'Not aired';
  return (
    <View style={styles.episode}>
      <View style={{ flex: 1, gap: 2 }}>
        <Pressable
          style={{ gap: 2 }}
          onPress={onOpen}
          onLongPress={onUpTo}
          // The long-press as a VoiceOver / TalkBack action (swipe up or down,
          // or TalkBack's actions menu), so it isn't gesture-only.
          accessibilityRole="button"
          accessibilityActions={[{ name: 'markUpTo', label: 'Mark watched up to here' }]}
          onAccessibilityAction={(ev) => ev.nativeEvent.actionName === 'markUpTo' && onUpTo()}
          accessibilityHint="Opens the episode; long-press marks up to here"
        >
          <Text variant="label" numberOfLines={1}>
            <Text variant="label" num style={{ color: colors.textMuted }}>
              {e.episode_number}.{' '}
            </Text>
            {episodeName(e, hides)}
          </Text>
          {failed ? null : <Roll text={line} variant="caption" />}
        </Pressable>
        {failed ? <SaveLine item={write} /> : null}
      </View>
      <Pressable
        disabled={!aired || pending}
        onPress={() =>
          watched
            ? Alert.alert(`Unmark ${code}?`, e.watch_count === 1 ? 'Its watch is removed from your diary.' : `Its ${e.watch_count} watches are deleted for good.`, [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Unmark', style: 'destructive', onPress: onUnmark },
              ])
            : onMark()
        }
        accessibilityRole="checkbox"
        accessibilityState={{ checked: watched || pending, busy: pending, disabled: !aired || pending }}
        accessibilityLabel={`${code} watched`}
        hitSlop={8}
        style={[styles.tick, { opacity: aired ? 1 : 0.3 }]}
      >
        <TickMark state={state} size={28} idle={<Icon name="check-circle" size={28} color={colors.borderStrong} />} />
      </Pressable>
    </View>
  );
}

function firstUnfinished(seasons: { season_number?: number; watched_episodes?: number; total_episodes?: number }[]) {
  return seasons.find((s) => (s.watched_episodes ?? 0) < (s.total_episodes ?? 0))?.season_number;
}

/**
 * Your progress through the show. A tick moves the fill along over duration.slow (its width:
 * a childless fill in a fixed-height bar, so nothing else is laid out again, and the rounded
 * end stays round, which scaleX would stretch); the first paint doesn't animate. Under
 * Reduce Motion it jumps (Reanimated's CSS transitions ignore the setting, so it is gated).
 */
function Progress({ percent }: { percent: number }) {
  const { colors } = useTheme();
  const reduced = useReduceMotion();
  return (
    <View style={[styles.bar, { backgroundColor: colors.bgElevated }]} accessible accessibilityLabel={`${Math.round(percent)}% watched`}>
      <Animated.View
        testID="progress-fill"
        style={[
          { width: `${Math.min(100, percent)}%`, height: '100%', backgroundColor: colors.accentYours, borderRadius: 3, borderCurve: 'continuous' },
          reduced ? null : { transitionProperty: 'width', transitionDuration: duration.slow, transitionTimingFunction: easeOut },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  episode: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  tick: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  bar: { height: 6, borderRadius: 3, overflow: 'hidden' },
});
