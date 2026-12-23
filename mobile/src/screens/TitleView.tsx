import { ScrollView, StyleSheet, View } from 'react-native';

import { ApiError } from '@/api/client';
import { Button } from '@/components/Button';
import { LoadError } from '@/components/LoadError';
import { Panel } from '@/components/Screen';
import { SeeAgain } from '@/components/SeeAgain';
import { Text } from '@/components/Text';
import { TitleStateLine } from '@/components/TitleStateLine';
import { useMyTitle, usePreferences, useTitleOverview } from '@/data/queries';
import { titleState } from '@/data/title-state';
import { useDetailScroll } from '@/layout/root-header';
import { useTabBarSpace } from '@/layout/tab-bar-space';
import { openLog, setWatchlist } from '@/lib/actions';
import { runtimeText, starText, year } from '@/lib/format';
import { useOutbox } from '@/offline';
import { useTheme } from '@/theme';

import { Top10Graph } from '@/components/Top10Graph';

import { CastAndCrew } from './cast-parts';
import { About, Charting, DetailSkeleton, Hero, Scores, WhereToWatch } from './title-parts';

/**
 * A film: an artwork-tinted hero, scores, your watches, where to watch here,
 * its charts and the facts. Shows use ShowView, which adds the episodes.
 */
export function TitleView({
  kind: k,
  id,
  embedded,
  initialTitle,
  initialPoster,
  sharedTag,
}: {
  kind: string;
  id: string;
  embedded?: boolean;
  initialTitle?: string;
  initialPoster?: string | null;
  /** The tag of the poster that opened the page. */
  sharedTag?: string;
}) {
  const kind = k === 'tv' ? 'tv' : 'movie';
  const { colors, gutter } = useTheme();
  const barSpace = useTabBarSpace();
  const detail = useDetailScroll(embedded);
  const prefs = usePreferences();
  const country = prefs.data?.country;
  const overview = useTitleOverview(kind, id, country);
  const mine = useMyTitle(kind, id);
  const outboxItems = useOutbox();

  const m = overview.data?.metadata;
  const snap = mine.data?.title;
  const state = mine.data?.state;
  const title = m?.title ?? snap?.title ?? initialTitle ?? '';
  const poster = m?.poster_path ?? snap?.poster_path ?? initialPoster;
  const yours = titleState(kind, id, state, outboxItems);
  // A 404 overview is expected (metareel has no catalogue entry; what /me/titles
  // knows is shown instead), so only other failures, or a pause offline, need a
  // connection. When /me/titles 404s too, there's no such title.
  const overviewMissing = isNotFound(overview.error);
  const missing = overviewMissing && isNotFound(mine.error);
  const failed = (q: { data?: unknown; isError: boolean; fetchStatus: string; error: unknown }) => !q.data && (q.isError || q.fetchStatus === 'paused') && !isNotFound(q.error);
  const loadFailed = failed(overview) || (overviewMissing && failed(mine));

  return (
    <ScrollView
      style={{ backgroundColor: colors.bgCanvas }}
      contentInsetAdjustmentBehavior={detail.contentInsetAdjustmentBehavior}
      contentContainerStyle={{ padding: gutter.compact, paddingTop: detail.paddingTop ?? gutter.compact, gap: 16, paddingBottom: 40 + barSpace }}
    >
      <Hero
        kind={kind}
        tmdbId={id}
        sharedTag={sharedTag}
        poster={poster}
        title={title}
        tint={snap?.poster_color}
        logo={m?.logo_path}
        certification={country ? m?.certifications?.[country] : undefined}
        facts={[year(m?.release_date ?? snap?.release_date), runtimeText(m?.runtime ?? snap?.runtime)].filter(Boolean).join(' · ')}
        lines={[(m?.genres ?? []).slice(0, 3).join(', ')]}
      >
        {missing ? null : (
          <>
            <TitleStateLine state={yours} />
            {yours.watched ? (
              <SeeAgain target={{ kind, id, title }} state={yours}>
                {kind === 'movie' ? <Button grow title="Log again" onPress={() => openLog({ kind, id, title, poster })} /> : null}
              </SeeAgain>
            ) : (
              <View style={styles.actions}>
                {kind === 'movie' ? <Button grow title="Log" onPress={() => openLog({ kind, id, title, poster })} /> : null}
                <Button grow kind="quiet" title={yours.onWatchlist ? 'On watchlist' : 'Watchlist'} onPress={() => setWatchlist({ kind, id, title }, !yours.onWatchlist)} />
              </View>
            )}
          </>
        )}
      </Hero>

      {/* With a 404 overview, what shows comes from /me/titles: wait for it too. */}
      {overview.isLoading || (overviewMissing && mine.isLoading) ? <DetailSkeleton testID="title-loading" /> : null}
      {missing ? (
        <Text variant="muted">This title couldn&apos;t be found.</Text>
      ) : loadFailed ? (
        <LoadError
          message={title ? "Couldn't load this title's details. They need a connection." : "Couldn't load this title. It needs a connection."}
          busy={overview.isFetching || mine.isFetching}
          onRetry={() => Promise.all([overview.refetch(), mine.refetch()])}
        />
      ) : null}
      <Scores overview={overview.data} />
      <Top10Graph kind={kind} id={id} />

      {state?.watch_count ? (
        <Panel title="Your watches">
          <Text>
            <Text num>{state.watch_count}</Text> {state.watch_count === 1 ? 'watch' : 'watches'}
            {state.rating ? <Text style={{ color: colors.accentYours }}>{`  ${starText(state.rating)}`}</Text> : null}
          </Text>
          {state.last_watched_at ? <Text variant="muted">Last on {new Date(state.last_watched_at).toLocaleDateString()}</Text> : null}
        </Panel>
      ) : null}

      <WhereToWatch overview={overview.data} country={country} kind={kind} id={id} />
      <CastAndCrew kind={kind} id={id} />
      <Charting overview={overview.data} />
      <About metadata={m} kind={kind} />
    </ScrollView>
  );
}

const isNotFound = (err: unknown) => err instanceof ApiError && err.status === 404;

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
});
