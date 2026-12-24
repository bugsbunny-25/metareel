import { useMemo, useState } from 'react';
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';

import type { components } from '@/api/schema';
import { Countdown, MediaCard, PosterTile, TickButton } from '@/components/Media';
import { Chip } from '@/components/Chip';
import { Icon } from '@/components/Icon';
import { Roll } from '@/components/Roll';
import { SaveLine } from '@/components/SaveLine';
import { StarredText } from '@/components/StarredText';
import { Text } from '@/components/Text';
import { daysUntil, type Group, moviesSplit, wholeHours } from '@/data/collections';
import { setFilmChoice, useFilmChoice } from '@/data/film-choice';
import { useFilmRows } from '@/data/film-rows';
import { FILM_RULES, savedText, tickOf } from '@/data/show-follow';
import { activeKeys, type FilterKey, filterLabel, filterRows, mostLimiting, NO_FILTERS, sortRows, unknownText, without } from '@/data/watchlist-filter';
import { CollectionScreen } from '@/layout/CollectionScreen';
import { useTwoPane } from '@/layout/ListDetail';
import { usePosterTag } from '@/layout/PosterTransition';
import { findTitle, openLog, openTitle } from '@/lib/actions';
import { type Phase, useFollow } from '@/lib/follow';
import { runtimeText, shortDay, starText, year } from '@/lib/format';
import { usePullToRefresh } from '@/lib/refresh';
import { useToday } from '@/lib/today';
import { usePersisted } from '@/lib/persisted';
import { type OutboxItem, retryWrite, titleWrite, useOutbox } from '@/offline';
import { useSaveState } from '@/offline/save-state';
import { TitleView } from '@/screens/TitleView';
import { useTheme } from '@/theme';

type Film = NonNullable<components['schemas']['TrackedTitleState']>;

type ViewMode = 'list' | 'grid';
const VIEWS: ViewMode[] = ['list', 'grid'];
const SEGMENTS = [
  { key: 'towatch' as const, label: 'To watch' },
  { key: 'upcoming' as const, label: 'Upcoming' },
];

/**
 * Movies: the films on your watchlist that are out (To watch) and those still
 * to come (Upcoming, by month with a countdown). Ticking a film opens the log
 * sheet, so the cinema, formats and money of a watch are kept. Filter opens
 * the sheet with length, genre, where, rating and order (film-filter.tsx);
 * what is on shows as chips above the list.
 */
export default function Movies() {
  const [segment, setSegment] = usePersisted('tabs.movies.segment', 'towatch', ['towatch', 'upcoming']);
  // To watch and Upcoming each keep their own list or grid.
  const [towatchView, setTowatchView] = usePersisted<ViewMode>('tabs.movies.view.towatch', 'list', VIEWS, 'tabs.movies.view');
  const [upcomingView, setUpcomingView] = usePersisted<ViewMode>('tabs.movies.view.upcoming', 'list', VIEWS, 'tabs.movies.view');
  const view = segment === 'towatch' ? towatchView : upcomingView;
  const setView = segment === 'towatch' ? setTowatchView : setUpcomingView;
  const twoPane = useTwoPane();
  const [selected, setSelected] = useState<string | null>(null);
  const today = useToday();
  const { filters, sort } = useFilmChoice();
  const towatch = segment === 'towatch';
  const on = towatch ? activeKeys(filters) : [];
  const data = useFilmRows(towatch ? filters.where : '', today);
  const { list, rows } = data;
  const pull = usePullToRefresh(data.refetch);
  const found = filterRows(rows, filters);
  const toWatch = sortRows(found.rows, sort).map((r) => r.film);
  const upcomingGroups = useMemo(() => moviesSplit(list.data?.titles ?? [], today).upcoming, [list.data, today]);
  // The list as it's drawn: a logged film shows its tick and your stars before it leaves.
  const follow = useFollow(toWatch, useOutbox(), FILM_RULES);
  const shown = follow.shown;

  const groups: Group<Film>[] = towatch ? (shown.length ? [{ key: 'towatch', title: '', data: [...shown] }] : []) : upcomingGroups;

  const summary = useMemo(() => {
    if (towatch) {
      if (!shown.length) return null;
      const mins = shown.reduce((n, f) => n + (f.runtime ?? 0), 0);
      const of = shown.length < rows.length ? `${shown.length} of ${rows.length}` : String(shown.length);
      return [`${of} ${rows.length === 1 ? 'film' : 'films'}`, mins ? wholeHours(mins) : ''].filter(Boolean).join(' · ');
    }
    const all = upcomingGroups.flatMap((g) => g.data);
    if (!all.length) return null;
    const next = daysUntil(all[0].release_date!, today);
    return `${all.length} ${all.length === 1 ? 'film' : 'films'} coming · the next in ${next === 1 ? '1 day' : `${next} days`}`;
  }, [towatch, upcomingGroups, shown, rows.length, today]);
  const unknown = towatch ? unknownText(found.unknown) : '';
  const drop = mostLimiting(rows, filters);
  const take = (k: FilterKey) => setFilmChoice({ filters: without(filters, k), sort });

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
      loading={list.isPending || data.pending}
      error={list.isError || data.stuck}
      empty={
        segment === 'upcoming'
          ? { heading: 'Nothing on the way', text: 'Films you save before they come out wait here, with a countdown.', art: 'movie', action: { title: 'Find a film', onPress: findTitle } }
          : !rows.length
            ? { heading: 'Nothing waiting', text: 'Films on your watchlist wait here once they’re out.', art: 'movie', action: { title: 'Find a film', onPress: findTitle } }
            : filters.where === 'mine' && data.hasServices === false
              ? {
                  heading: 'Which services do you pay for?',
                  text: 'Pick them once, and this shows the films on your watchlist you can watch without paying for anything else.',
                  action: { title: 'Pick in Settings', onPress: () => router.push('/settings') },
                }
              : {
                  heading: 'No film fits all of that',
                  text: drop ? `Without “${filterLabel(filters, drop.key)}” there ${drop.n === 1 ? 'is 1' : `are ${drop.n}`}.` : `None of the ${rows.length} films on your watchlist fits.`,
                  action: drop ? { title: `Take off ${filterLabel(filters, drop.key)}`, onPress: () => take(drop.key) } : { title: 'Clear the filters', onPress: () => setFilmChoice({ filters: NO_FILTERS, sort }) },
                }
      }
      filtered={on.length > 0 && rows.length > 0}
      refreshing={pull.refreshing}
      onRefresh={pull.onRefresh}
      summaryRight={towatch && rows.length ? <FilterButton on={on.length} /> : null}
      banner={
        on.length ? (
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {on.map((k) => (
                <Chip key={k} selected label={filterLabel(filters, k)} onRemove={() => take(k)} />
              ))}
            </View>
            {unknown ? <Text variant="caption">Left out: {unknown}.</Text> : null}
          </View>
        ) : null
      }
      detail={selected ? <TitleView key={selected} kind="movie" id={selected} embedded /> : null}
      placeholder="Pick a film to see it here."
    />
  );
}

const releaseText = (date?: string) => (date ? shortDay(date) : '');

/** Opens the filter sheet. */
function FilterButton({ on }: { on: number }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={() => router.push('/film-filter')}
      accessibilityRole="button"
      accessibilityLabel={on ? `Filter and sort, ${on} on` : 'Filter and sort'}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingLeft: 12, opacity: pressed ? 0.7 : 1 })}
    >
      <Icon name="filter" size={18} color={colors.textPrimary} />
      <Text variant="label">Filter</Text>
    </Pressable>
  );
}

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
  const facts = [year(f.release_date), runtimeText(f.runtime), f.imdb_rating ? `IMDb ${f.imdb_rating.toFixed(1)}` : ''].filter(Boolean).join(' · ');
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
        <Roll text={line} variant="muted" num look={(t) => <StarredText text={t} />} />
      )}
    </MediaCard>
  );
}
