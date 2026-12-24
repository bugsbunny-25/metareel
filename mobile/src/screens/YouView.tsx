import { type Href, Link, router } from 'expo-router';
import { type ComponentRef, type ReactNode, useRef } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { useSignedIn } from '@/auth/session';
import { EmptyPage } from '@/components/EmptyPage';
import { Icon } from '@/components/Icon';
import { LoadError } from '@/components/LoadError';
import { PosterTile } from '@/components/Media';
import { Poster } from '@/components/Poster';
import { RollCounts } from '@/components/Roll';
import { Skeleton } from '@/components/Skeleton';
import { Text } from '@/components/Text';
import { recentDistinct } from '@/data/collections';
import { useAccount, useDetailedStats, useDiary, useSavings, useShowQueue, useStatsYear } from '@/data/queries';
import { useLibrary } from '@/data/scope';
import { planToPayOff, yearSentence } from '@/data/you';
import { yearPicture } from '@/data/year-picture';
import { usePosterTag } from '@/layout/PosterTransition';
import { useTabBarSpace } from '@/layout/tab-bar-space';
import { useTabScrollToTop } from '@/layout/tab-scroll';
import { tabBodyScroll } from '@/layout/TabbedRoot';
import { useWindowClass } from '@/layout/window-class';
import { titleHref } from '@/lib/actions';
import { useWhileFocused } from '@/lib/follow';
import { episodeCode, starText, tmdbKind } from '@/lib/format';
import { usePullToRefresh } from '@/lib/refresh';
import { useToday } from '@/lib/today';
import { BreakEven, SectionHead } from '@/screens/stats-parts';
import { useTheme } from '@/theme';

const LATELY = 14;

/**
 * You's first page: your year in one sentence, then only cards that lead somewhere (your year, a
 * cinema plan still to pay off, shows you left behind, statistics), and what you watched lately.
 */
export function YouView({ onOpen }: { onOpen: (page: 'diary') => void }) {
  const tag = usePosterTag();
  const { colors, gutter } = useTheme();
  const barSpace = useTabBarSpace();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  useTabScrollToTop('(you)', () => scrollRef.current?.scrollTo({ y: 0, animated: true }));
  const pad = useWindowClass() === 'compact' ? gutter.compact : 24;
  // Four across the card: its padding and the gaps between them come off first.
  const posterWidth = Math.min(96, Math.floor((useWindowDimensions().width - 2 * pad - 2 * 16 - 3 * 10) / 4));
  const session = useSignedIn();
  const account = useAccount();
  const today = useToday();
  const thisYear = Number(today.slice(0, 4));
  const stats = useDetailedStats('');
  const year = useStatsYear(thisYear);
  const savings = useSavings();
  const queue = useShowQueue();
  const diary = useDiary();
  const library = useLibrary().data;
  const pull = usePullToRefresh(() => Promise.all([stats.refetch(), year.refetch(), savings.refetch(), queue.refetch(), diary.refetch(), account.refetch()]));
  // What you logged elsewhere rolls in when you're back to see it.
  const s = useWhileFocused(stats.data);
  const plan = planToPayOff(useWhileFocused(savings.data)?.subscriptions ?? []);
  const name = account.data?.user?.username ?? session.user.username;
  const picture = yearPicture(year.data, (t) => library?.get(`${t.tmdb_kind}:${t.tmdb_id}`)?.poster_path);
  const behind = (queue.data?.shows ?? []).filter((x) => x.stage === 'stalled');
  const lately = recentDistinct(diary.data?.pages.flatMap((p) => p.watches ?? []) ?? [], LATELY);
  const failed = !s && (stats.isError || stats.fetchStatus === 'paused');

  return (
    <ScrollView
      ref={scrollRef}
      style={{ backgroundColor: colors.bgCanvas }}
      contentInsetAdjustmentBehavior={tabBodyScroll.contentInsetAdjustmentBehavior}
      contentContainerStyle={{ paddingTop: tabBodyScroll.paddingTop, paddingHorizontal: pad, paddingBottom: 32 + barSpace }}
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.textMuted} />}
    >
      <View style={styles.column}>
        <View style={styles.profile}>
          <View style={[styles.avatar, { backgroundColor: colors.bgElevated }]}>
            <Text variant="display" style={{ fontSize: 28 }}>
              {name.slice(0, 1).toUpperCase()}
            </Text>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="title" numberOfLines={1} accessibilityRole="header">
              {name}
            </Text>
            {s ? <RollCounts text={yearSentence(s)} variant="muted" num /> : failed ? null : <Skeleton width={220} height={16} radius={4} />}
          </View>
        </View>
        {failed ? <LoadError message="Couldn't load your numbers. They need a connection." busy={stats.isFetching} onRetry={() => stats.refetch()} /> : null}

        {picture ? (
          <LinkCard title={`Your ${thisYear}`} href="/year">
            <View style={styles.year}>
              {picture.posters.map((p) => (
                <Poster key={p} path={p} title="" width={posterWidth} />
              ))}
            </View>
          </LinkCard>
        ) : null}

        {plan ? (
          <LinkCard title="Cinema plan" href="/subscriptions">
            <BreakEven done={plan.done} need={plan.need} what="films to break even" />
          </LinkCard>
        ) : null}

        {behind.length ? (
          <LinkCard title="Not watched in a while" href="/tv">
            <View style={styles.behind}>
              {behind.slice(0, 3).map((x) => (
                <Poster key={x.tmdb_id} path={x.poster_path} title={x.title ?? ''} width={46} />
              ))}
              <Text variant="muted" style={{ flex: 1 }}>
                Go on, or put on hold
              </Text>
            </View>
          </LinkCard>
        ) : null}

        <LinkCard title="Statistics" href="/stats">
          <Text variant="muted">Genres, days, ratings, places</Text>
        </LinkCard>

        {lately.length ? (
          <View style={{ gap: 8 }}>
            <SectionHead title="Lately" onMore={() => onOpen('diary')} />
            <FlatList
              horizontal
              data={lately}
              keyExtractor={(w) => String(w.id)}
              showsHorizontalScrollIndicator={false}
              style={{ marginHorizontal: -pad }}
              contentContainerStyle={{ gap: 12, paddingHorizontal: pad }}
              renderItem={({ item: w }) => {
                const t = { kind: tmdbKind(w.tmdb_kind), id: w.tmdb_id ?? '', title: w.title, poster: w.poster_path };
                const shared = tag('lately', w.id);
                return (
                  <PosterTile
                    width={112}
                    poster={w.poster_path}
                    title={w.title ?? ''}
                    kind={t.kind}
                    tmdbId={t.id}
                    sharedTag={shared}
                    line={w.subject_kind === 'episode' ? episodeCode(w.season_number, w.episode_number) : null}
                    caption={w.subject_kind === 'episode' ? null : starText(w.rating) || null}
                    href={titleHref({ ...t, tag: shared })}
                  />
                );
              }}
            />
          </View>
        ) : diary.isSuccess ? (
          <EmptyPage heading="Nothing logged yet" text="What you watch shows up here, with your year in numbers." action={{ title: 'Find something to log', onPress: () => router.push({ pathname: '/search', params: { mode: 'log' } }) }} />
        ) : null}
      </View>
    </ScrollView>
  );
}

/** A card that opens a page. */
function LinkCard({ title, href, children }: { title: string; href: Href; children: ReactNode }) {
  const { colors, radius } = useTheme();
  return (
    <Link href={href} asChild>
      <Pressable accessibilityRole="link">
        <View style={[styles.card, { backgroundColor: colors.bgSurface, borderRadius: radius.panel }]}>
          <View style={styles.head}>
            <Text variant="heading" style={{ flex: 1 }}>
              {title}
            </Text>
            <Icon name="chevron" size={18} color={colors.accentYours} />
          </View>
          {children}
        </View>
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  column: { gap: 14, width: '100%', maxWidth: 760, alignSelf: 'center' },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 4 },
  avatar: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  card: { padding: 16, gap: 10, borderCurve: 'continuous' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  year: { flexDirection: 'row', gap: 10 },
  behind: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
