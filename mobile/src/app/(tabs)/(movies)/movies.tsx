import { useMemo, useState } from 'react';
import { router } from 'expo-router';
import { View } from 'react-native';

import type { components } from '@/api/schema';
import { Button } from '@/components/Button';
import { Countdown, MediaCard, PosterTile, TickButton } from '@/components/Media';
import { Chip } from '@/components/Chip';
import { Roll } from '@/components/Roll';
import { SaveLine } from '@/components/SaveLine';
import { Text } from '@/components/Text';
import { daysUntil, type FilmSort, type Group, hoursText, moviesSplit, onMyServices, sortToWatch } from '@/data/collections';
import { usePreferences, useWatchlist, useWatchlistInsights } from '@/data/queries';
import { useScope } from '@/data/scope';
import { FILM_RULES, savedText, tickOf } from '@/data/show-follow';
import { CollectionScreen } from '@/layout/CollectionScreen';
import { useTwoPane } from '@/layout/ListDetail';
import { usePosterTag } from '@/layout/PosterTransition';
import { openLog, openTitle } from '@/lib/actions';
import { type Phase, useFollow } from '@/lib/follow';
import { runtimeText, starText, year } from '@/lib/format';
import { usePullToRefresh } from '@/lib/refresh';
import { useToday } from '@/lib/today';
import { usePersisted } from '@/lib/persisted';
import { type OutboxItem, retryWrite, titleWrite, useOutbox } from '@/offline';
import { useSaveState } from '@/offline/save-state';
import { TitleView } from '@/screens/TitleView';
import { useTheme } from '@/theme';

type Film = NonNullable<components['schemas']['TrackedTitleState']>;

const SORTS: [FilmSort, string][] = [
  ['added', 'Added'],
  ['latest', 'Latest release'],
  ['earliest', 'Earliest release'],
];


type ViewMode = 'list' | 'grid';
const VIEWS: ViewMode[] = ['list', 'grid'];
const SEGMENTS = [
  { key: 'towatch' as const, label: 'To watch' },
  { key: 'upcoming' as const, label: 'Upcoming' },
];

/**
 * Movies: the films on your watchlist that are out (To watch, in your
 * watchlist order) and those still to come (Upcoming, by month with a
 * countdown). Ticking a film opens the log sheet, so the cinema, formats and
 * money of a watch are kept. "On my services" narrows To watch to the films
 * streaming on a service you pay for in your country (the watchlist
 * insights, fetched only while it's on).
 */
export default function Movies() {
  const [segment, setSegment] = usePersisted('tabs.movies.segment', 'towatch', ['towatch', 'upcoming']);
  // To watch and Upcoming each keep their own list or grid.
  const [towatchView, setTowatchView] = usePersisted<ViewMode>('tabs.movies.view.towatch', 'list', VIEWS, 'tabs.movies.view');
  const [upcomingView, setUpcomingView] = usePersisted<ViewMode>('tabs.movies.view.upcoming', 'list', VIEWS, 'tabs.movies.view');
  const view = segment === 'towatch' ? towatchView : upcomingView;
  const setView = segment === 'towatch' ? setTowatchView : setUpcomingView;
  const list = useWatchlist();
  const twoPane = useTwoPane();
  const [selected, setSelected] = useState<string | null>(null);
  const today = useToday();
  const [sort, setSort] = usePersisted<FilmSort>('tabs.movies.sort', 'added', ['added', 'latest', 'earliest']);
  const [onMine, setOnMine] = usePersisted<'off' | 'on'>('tabs.movies.onmine', 'off', ['off', 'on']);
  const prefs = usePreferences();
  const { country } = useScope({ country: prefs.data?.country, provider: prefs.data?.provider });
  const filtering = segment === 'towatch' && onMine === 'on';
  const insights = useWatchlistInsights(country, filtering, 'mine');
  // Offline with nothing cached the query pauses instead of failing: show that as an error to pull.
  const insightsOffline = filtering && !insights.data && insights.fetchStatus === 'paused';
  const myServices = insights.data?.my_services?.length ?? 0;
  const pull = usePullToRefresh(() => Promise.all([list.refetch(), filtering ? insights.refetch() : null]));
  const split = useMemo(() => {
    const s = moviesSplit(list.data?.titles ?? [], today);
    return { ...s, toWatch: sortToWatch(s.toWatch, sort) };
  }, [list.data, today, sort]);
  const mine = insights.data?.streaming_now;
  const toWatch = useMemo(() => (filtering ? onMyServices(split.toWatch, mine ?? []) : split.toWatch), [filtering, split, mine]);
  // The list as it's drawn: a logged film shows its tick and your stars before it leaves.
  const follow = useFollow(toWatch, useOutbox(), FILM_RULES);
  const shown = follow.shown;

  const groups: Group<Film>[] =
    segment === 'towatch' ? (shown.length ? [{ key: 'towatch', title: filtering ? 'On your services' : 'Out now', data: [...shown] }] : []) : split.upcoming;

  const summary = useMemo(() => {
    if (segment === 'towatch') {
      if (!shown.length) return null;
      const mins = shown.reduce((n, f) => n + (f.runtime ?? 0), 0);
      return `${shown.length} ${shown.length === 1 ? 'film' : 'films'} · ${hoursText(mins)} of watching${filtering ? ' on your services' : ''}`;
    }
    const all = split.upcoming.flatMap((g) => g.data);
    if (!all.length) return null;
    const next = daysUntil(all[0].release_date!, today);
    return `${all.length} ${all.length === 1 ? 'film' : 'films'} coming · the next in ${next === 1 ? '1 day' : `${next} days`}`;
  }, [segment, split, shown, filtering, today]);

  const tag = usePosterTag();
  const open = (f: Film) => (twoPane ? setSelected(f.tmdb_id ?? null) : openTitle({ kind: 'movie', id: f.tmdb_id ?? '', title: f.title, poster: f.poster_path, tag: tag('film', f.tmdb_id) }));

  return (
    <CollectionScreen<Film, 'towatch' | 'upcoming'>
      title="Movies"
      tab="(movies)"
      view={view}
      onView={setView}
      segments={SEGMENTS}
      segment={segment}
      onSegment={setSegment}
      groups={groups}
      itemKey={FILM_RULES.key}
      motion={follow}
      renderRow={(f) => <FilmCard film={f} today={today} upcoming={segment === 'upcoming'} phase={follow.phase(FILM_RULES.key(f))} held={follow.write(FILM_RULES.key(f))} selected={twoPane && selected === f.tmdb_id} onOpen={open} />}
      renderTile={(f, width) => {
        const days = f.release_date ? daysUntil(f.release_date, today) : 0;
        return (
          <PosterTile
            width={width}
            poster={f.poster_path}
            title={f.title ?? ''}
            kind="movie"
            tmdbId={f.tmdb_id}
            sharedTag={tag('film', f.tmdb_id)}
            badge={segment === 'upcoming' ? (days === 1 ? 'Tomorrow' : `${days} days`) : null}
            badgeSide="right"
            caption={segment === 'upcoming' ? releaseText(f.release_date) : null}
            selected={twoPane && selected === f.tmdb_id}
            onPress={() => open(f)}
          />
        );
      }}
      summary={summary}
      loading={list.isPending || (filtering && insights.isPending && !insightsOffline)}
      error={list.isError || (filtering && insights.isError) || insightsOffline}
      empty={
        segment === 'upcoming'
          ? 'No films on your watchlist are still to come.'
          : !split.toWatch.length
            ? 'No films waiting. Add some to your watchlist from a title page.'
            : filtering && !myServices
              ? <NoServices onShowAll={() => setOnMine('off')} />
              : `None of these films is streaming on your services in ${country} right now.`
      }
      refreshing={pull.refreshing}
      onRefresh={pull.onRefresh}
      banner={
        segment === 'towatch' && split.toWatch.length ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Chip label="On my services" selected={onMine === 'on'} onPress={() => setOnMine(onMine === 'on' ? 'off' : 'on')} />
              {split.toWatch.length > 1 ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="Sort">
                  {SORTS.map(([v, label]) => (
                    <Chip key={v} label={label} selected={sort === v} onPress={() => setSort(v)} />
                  ))}
                </View>
              ) : null}
            </View>
          ) : null
      }
      detail={selected ? <TitleView key={selected} kind="movie" id={selected} embedded /> : null}
      placeholder="Pick a film to see it here."
    />
  );
}

/** "On my services" with no services set: they're picked in Settings (or on the web's Discover). */
function NoServices({ onShowAll }: { onShowAll: () => void }) {
  return (
    <View style={{ marginTop: 16, gap: 10, alignItems: 'flex-start' }}>
      <Text variant="heading">Which services do you pay for?</Text>
      <Text variant="muted">
        Pick them once in Settings and this shows the films on your watchlist you can watch without paying for anything else.
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button title="Pick in Settings" onPress={() => router.push('/settings')} />
        <Button kind="quiet" title="Show every film" onPress={onShowAll} />
      </View>
    </View>
  );
}

const releaseText = (date?: string) =>
  date ? new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';

function FilmCard({
  film: f,
  today,
  upcoming,
  phase,
  held,
  selected,
  onOpen,
}: {
  film: Film;
  today: string;
  upcoming: boolean;
  /** Set while its log is in and the card is about to leave, with that log. */
  phase?: Phase;
  held?: OutboxItem;
  selected: boolean;
  onOpen: (f: Film) => void;
}) {
  const { colors } = useTheme();
  const tag = usePosterTag();
  const queue = useOutbox();
  const write = held ?? titleWrite(queue, 'watch', 'movie', f.tmdb_id ?? '');
  const save = useSaveState(held ? undefined : write);
  const tick = tickOf(save, phase);
  const failed = tick === 'idle' && save === 'failed';
  const facts = [year(f.release_date), runtimeText(f.runtime)].filter(Boolean).join(' · ');
  const line = tick === 'idle' ? facts : savedText(save, tick, ['Watched', starText(write?.meta?.rating as number | null)].filter(Boolean).join(' '));
  return (
    <MediaCard
      poster={f.poster_path}
      title={f.title ?? ''}
      kind="movie"
      tmdbId={f.tmdb_id}
      sharedTag={tag('film', f.tmdb_id)}
      selected={selected}
      onPress={() => onOpen(f)}
      write={write}
      accessibilityLabel={failed ? `${f.title}, didn't save` : tick === 'idle' ? f.title : `${f.title}, ${savedText(save, tick).toLowerCase()}`}
      right={
        upcoming ? (
          <Countdown days={daysUntil(f.release_date!, today)} />
        ) : (
          <TickButton
            state={tick}
            label={failed ? `Retry ${f.title}` : `Log ${f.title}`}
            focusKey={FILM_RULES.key(f)}
            // Refused: send the same log again, rather than an empty form.
            onPress={() => (failed && write ? void retryWrite(write.id) : openLog({ kind: 'movie', id: f.tmdb_id ?? '', title: f.title, poster: f.poster_path }))}
          />
        )
      }
    >
      <Text variant="heading" numberOfLines={2}>
        {f.title}
      </Text>
      {upcoming ? (
        <Text variant="label" style={{ color: colors.accentYours }}>
          {releaseText(f.release_date)}
        </Text>
      ) : failed ? (
        <SaveLine item={write} />
      ) : (
        <Roll text={line} variant="muted" num look={(t) => <Stars text={t} />} />
      )}
    </MediaCard>
  );
}

/** Text with its stars in orange, your own colour. */
function Stars({ text }: { text: string }) {
  const { colors } = useTheme();
  return text.split(/([★½]+)/).map((t, i) =>
    i % 2 ? (
      <Text key={i} variant="muted" style={{ color: colors.accentYours }}>
        {t}
      </Text>
    ) : (
      t
    ),
  );
}
