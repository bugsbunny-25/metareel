import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { ApiError } from '@/api/client';
import { Button } from '@/components/Button';
import { LoadError } from '@/components/LoadError';
import { Roll } from '@/components/Roll';
import { SaveLine } from '@/components/SaveLine';
import { Panel } from '@/components/Screen';
import { SeeAgain } from '@/components/SeeAgain';
import { Settle } from '@/components/Skeleton';
import { Text } from '@/components/Text';
import { TitleStateLine } from '@/components/TitleStateLine';
import { WatchlistButton } from '@/components/WatchlistButton';
import { useMyTitle, usePreferences, useTitleOverview } from '@/data/queries';
import { titleState } from '@/data/title-state';
import { useDetailScroll } from '@/layout/root-header';
import { useTabBarSpace } from '@/layout/tab-bar-space';
import { openLog } from '@/lib/actions';
import { runtimeText, starText, year } from '@/lib/format';
import { arriving, reflow, ROLL_NUMBER, useLinger, useReduceMotion } from '@/lib/motion';
import { titleWrite, useOutbox } from '@/offline';
import { useTheme } from '@/theme';

import { Top10Graph } from '@/components/Top10Graph';

import { CastAndCrew } from './cast-parts';
import { About, Charting, DetailSkeleton, Hero, Scores, WhereToWatch } from './title-parts';

/**
 * A film: its artwork, name and buttons, scores, your watches, where to watch here,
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
  // Not known until the details are in; a page that can't load them has none.
  const art = m?.backdrop_path || (overview.isPending && overview.fetchStatus !== 'paused' ? undefined : null);
  const poster = m?.poster_path ?? snap?.poster_path ?? initialPoster;
  const yours = titleState(kind, id, state, outboxItems);
  // A first watch logged from here opens its own panel, and what is below slides
  // down; a page that loads with watches doesn't move.
  const reduced = useReduceMotion();
  const logging = useLinger(titleWrite(outboxItems, 'watch', kind, id)?.status === 'pending', 1000);
  const watches = state?.watch_count ?? 0;
  const [first, setFirst] = useState(false);
  if (logging && mine.data && !watches && !first) setFirst(true);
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
        art={art}
        bleed={gutter.compact}
        above={detail.paddingTop ?? gutter.compact}
        status={missing ? null : <TitleStateLine state={yours} />}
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
            {yours.watched ? (
              <SeeAgain target={{ kind, id, title }} state={yours}>
                {kind === 'movie' ? <Button grow={art === null} title="Log again" onPress={() => openLog({ kind, id, title, poster })} /> : null}
              </SeeAgain>
            ) : (
              <View style={styles.actions}>
                {kind === 'movie' ? <Button grow title="Log" onPress={() => openLog({ kind, id, title, poster })} /> : null}
                <WatchlistButton target={{ kind, id, title }} on={yours.onWatchlist} />
              </View>
            )}
            <SaveLine item={titleWrite(outboxItems, 'watch', kind, id)} reason />
            <SaveLine item={titleWrite(outboxItems, 'watchlist', kind, id)} reason />
          </>
        )}
      </Hero>

      {/* With a 404 overview, what shows comes from /me/titles: wait for it too. */}
      <Settle loading={overview.isLoading || (overviewMissing && mine.isLoading)} style={{ gap: 16 }} skeleton={<DetailSkeleton testID="title-loading" />}>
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

      {watches ? (
        <Panel title="Your watches" entering={first ? arriving(reduced) : undefined}>
          <View style={styles.watches} accessible>
            <Roll text={String(watches)} by={ROLL_NUMBER} num />
            <Text>{watches === 1 ? 'watch' : 'watches'}</Text>
            {state?.rating ? <Text style={{ color: colors.accentYours }}>{starText(state.rating)}</Text> : null}
          </View>
          {state?.last_watched_at ? <Roll text={`Last on ${new Date(state.last_watched_at).toLocaleDateString()}`} variant="muted" /> : null}
        </Panel>
      ) : null}

      <Animated.View layout={logging ? reflow : undefined} style={{ gap: 16 }}>
        <WhereToWatch overview={overview.data} country={country} kind={kind} id={id} />
        <CastAndCrew kind={kind} id={id} />
        <Charting overview={overview.data} />
        <About metadata={m} kind={kind} />
      </Animated.View>
      </Settle>
    </ScrollView>
  );
}

const isNotFound = (err: unknown) => err instanceof ApiError && err.status === 404;

const styles = StyleSheet.create({
  watches: { flexDirection: 'row', alignItems: 'baseline', gap: 5 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
});
