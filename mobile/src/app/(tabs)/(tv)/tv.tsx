import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import type { components } from '@/api/schema';
import { Badge, Countdown, MediaCard, PosterTile, TickButton } from '@/components/Media';
import { Roll } from '@/components/Roll';
import { SaveLine } from '@/components/SaveLine';
import { Text } from '@/components/Text';
import { daysUntil, episodeBadge, type Group, hoursText, nextPerShow, tvToWatch, tvUpcoming } from '@/data/collections';
import { useShowQueue, useUpcoming } from '@/data/queries';
import { percentWith, savedText, showRules, tickOf } from '@/data/show-follow';
import { nameAfterCode } from '@/data/spoilers';
import { useHides } from '@/data/use-hides';
import { CollectionScreen } from '@/layout/CollectionScreen';
import { useTwoPane } from '@/layout/ListDetail';
import { findTitle, markEpisode, openEpisode, openTitle } from '@/lib/actions';
import { episodeCode, runtimeText, shortDay } from '@/lib/format';
import { type Phase, useFollow } from '@/lib/follow';
import { duration } from '@/lib/motion';
import { usePersisted } from '@/lib/persisted';
import { usePullToRefresh } from '@/lib/refresh';
import { useToday } from '@/lib/today';
import { episodeWrite, useOutbox } from '@/offline';
import { useSaveState } from '@/offline/save-state';
import { EpisodeView } from '@/screens/EpisodeView';
import { ShowView } from '@/screens/ShowView';
import { useTheme } from '@/theme';

type Show = components['schemas']['ShowQueueItem'];
type Episode = components['schemas']['UpcomingEpisode'];
type Item = { type: 'show'; show: Show } | { type: 'episode'; ep: Episode };


const RULES = showRules('s');
const TO_WATCH = ['new_episodes', 'watching', 'stalled', 'not_started', 'on_hold'];
const isEpisode = (a: { show: string; season: number; episode: number } | null, show?: string, ep?: Show['next_episode']) =>
  !!a && !!ep && a.show === show && a.season === ep.season_number && a.episode === ep.episode_number;

type ViewMode = 'list' | 'grid';
const VIEWS: ViewMode[] = ['list', 'grid'];
const SEGMENTS = [
  { key: 'towatch' as const, label: 'To watch' },
  { key: 'upcoming' as const, label: 'Upcoming' },
];

/**
 * TV: the next episode of every show you're on (To watch), and what airs
 * next (Upcoming), as cards or a poster grid.
 */
export default function TV() {
  const [segment, setSegment] = usePersisted('tabs.tv.segment', 'towatch', ['towatch', 'upcoming']);
  const queue = useShowQueue();
  const upcoming = useUpcoming();
  const pull = usePullToRefresh(() => Promise.all([queue.refetch(), upcoming.refetch()]));
  const twoPane = useTwoPane();
  // What's shown beside the list: an episode (picked from either list), or
  // its whole show after "View whole series".
  const [selected, setSelected] = useState<string | null>(null);
  const [episodeSel, setEpisodeSel] = useState<{ show: string; season: number; episode: number } | null>(null);
  // To watch and Upcoming each keep their own list or grid.
  const [towatchView, setTowatchView] = usePersisted<ViewMode>('tabs.tv.view.towatch', 'list', VIEWS, 'tabs.tv.view');
  const [upcomingView, setUpcomingView] = usePersisted<ViewMode>('tabs.tv.view.upcoming', 'list', VIEWS, 'tabs.tv.view');
  const view = segment === 'towatch' ? towatchView : upcomingView;
  const setView = segment === 'towatch' ? setTowatchView : setUpcomingView;
  const today = useToday();

  const open = (id: string, title?: string, poster?: string | null) => {
    setEpisodeSel(null);
    if (twoPane) setSelected(id);
    else openTitle({ kind: 'tv', id, title, poster });
  };
  const openEpisodeOf = (show: string, season: number, episode: number) => {
    setSelected(null);
    if (twoPane) setEpisodeSel({ show, season, episode });
    else openEpisode(show, season, episode);
  };
  const openEp = (ep: Episode) => openEpisodeOf(ep.tmdb_id ?? '', ep.season_number ?? 0, ep.episode_number ?? 1);
  // A show in To watch opens its next episode.
  const openNext = (s: Show) =>
    s.next_episode ? openEpisodeOf(s.tmdb_id ?? '', s.next_episode.season_number ?? 0, s.next_episode.episode_number ?? 1) : open(s.tmdb_id ?? '', s.title, s.poster_path);
  const isSel = (ep: Episode) =>
    twoPane && episodeSel?.show === ep.tmdb_id && episodeSel?.season === ep.season_number && episodeSel?.episode === ep.episode_number;
  const isShowSel = (id?: string) => twoPane && !!id && (selected === id || episodeSel?.show === id);

  // Memoised so the lists below only recompute when the data changes.
  const toWatch = useMemo(() => (queue.data?.shows ?? []).filter((s) => s.next_episode && TO_WATCH.includes(s.stage ?? '')), [queue.data]);
  // The list as it's drawn: a ticked show moves on once its tick has been seen.
  const follow = useFollow(toWatch, useOutbox(), RULES);
  const shows = follow.shown;

  // Beside the list, the episode shown follows a tick made on its row to the next one.
  const [ticked, setTicked] = useState<{ show: string; season: number; episode: number } | null>(null);
  const after = ticked ? shows.find((s) => s.tmdb_id === ticked.show) : undefined;
  if (ticked && !isEpisode(ticked, after?.tmdb_id, after?.next_episode)) {
    setTicked(null);
    const n = after?.next_episode;
    if (n && isEpisode(episodeSel, ticked.show, { season_number: ticked.season, episode_number: ticked.episode })) {
      setEpisodeSel({ show: ticked.show, season: n.season_number ?? 0, episode: n.episode_number ?? 1 });
    }
  }
  const eps = useMemo(() => upcoming.data?.episodes ?? [], [upcoming.data]);
  const groups: Group<Item>[] = useMemo(() => {
    if (segment === 'towatch') return tvToWatch([...shows]).map((g) => ({ ...g, data: g.data.map((show) => ({ type: 'show' as const, show })) }));
    // The grid shows one poster per show; the list every episode by day.
    if (view === 'grid') {
      const next = nextPerShow(eps);
      return next.length ? [{ key: 'next', title: 'Next to air', data: next.map((ep) => ({ type: 'episode' as const, ep })) }] : [];
    }
    return tvUpcoming(eps, today).map((g) => ({ ...g, data: g.data.map((ep) => ({ type: 'episode' as const, ep })) }));
  }, [segment, view, shows, eps, today]);

  const summary = useMemo(() => {
    if (segment === 'towatch') {
      const on = shows;
      if (!on.length) return null;
      const left = on.reduce((n, s) => n + (s.remaining_episodes ?? 0), 0);
      const mins = on.reduce((n, s) => n + (s.minutes_left ?? 0), 0);
      return `${on.length} ${on.length === 1 ? 'show' : 'shows'} · ${left} ${left === 1 ? 'episode' : 'episodes'} · ${hoursText(mins)} to catch up`;
    }
    if (!eps.length) return null;
    const week = eps.filter((e) => e.air_date && daysUntil(e.air_date, today) < 7).length;
    const showsCount = new Set(eps.map((e) => e.tmdb_id)).size;
    return `${week} ${week === 1 ? 'episode' : 'episodes'} this week · ${showsCount} ${showsCount === 1 ? 'show' : 'shows'} coming back`;
  }, [segment, shows, eps, today]);

  const q = segment === 'towatch' ? queue : upcoming;
  return (
    <CollectionScreen<Item, 'towatch' | 'upcoming'>
      title="TV"
      tab="(tv)"
      view={view}
      onView={setView}
      segments={SEGMENTS}
      segment={segment}
      onSegment={setSegment}
      groups={groups}
      itemKey={(i) => (i.type === 'show' ? RULES.key(i.show) : `e${i.ep.tmdb_id}-${i.ep.season_number}-${i.ep.episode_number}`)}
      renderRow={(i) =>
        i.type === 'show' ? (
          <ShowCard
            show={i.show}
            phase={follow.phase(RULES.key(i.show))}
            selected={isShowSel(i.show.tmdb_id)}
            onOpen={() => openNext(i.show)}
            onTick={() => {
              const ep = i.show.next_episode!;
              setTicked({ show: i.show.tmdb_id ?? '', season: ep.season_number!, episode: ep.episode_number! });
              markEpisode(i.show.tmdb_id ?? '', i.show.title ?? '', ep.season_number!, ep.episode_number!);
            }}
          />
        ) : (
          <EpisodeCard ep={i.ep} today={today} selected={isSel(i.ep)} onOpen={() => openEp(i.ep)} />
        )
      }
      renderTile={(i, width) =>
        i.type === 'show' ? (
          <ShowTile show={i.show} width={width} phase={follow.phase(RULES.key(i.show))} selected={isShowSel(i.show.tmdb_id)} onOpen={() => openNext(i.show)} />
        ) : (
          <PosterTile
            width={width}
            poster={i.ep.poster_path}
            title={i.ep.show_title ?? ''}
            kind="tv"
            tmdbId={i.ep.tmdb_id}
            badge={countdownBadge(daysUntil(i.ep.air_date ?? today, today))}
            badgeSide="right"
            caption={episodeCode(i.ep.season_number, i.ep.episode_number)}
            selected={isSel(i.ep)}
            onPress={() => openEp(i.ep)}
          />
        )
      }
      summary={summary}
      loading={q.isPending}
      error={q.isError}
      empty={
        segment === 'towatch'
          ? { heading: 'Nothing to catch up on', text: 'Shows you save or start watching wait here, with their next episode.', art: 'tv', action: { title: 'Find a show', onPress: findTitle } }
          : { heading: 'Nothing on the way', text: 'New episodes of your shows in the next six months show here, with a countdown.', art: 'tv', action: { title: 'Find a show', onPress: findTitle } }
      }
      refreshing={pull.refreshing}
      onRefresh={pull.onRefresh}
      motion={follow}
      detail={
        episodeSel ? (
          <Animated.View key={`${episodeSel.show}-${episodeSel.season}-${episodeSel.episode}`} entering={FadeIn.duration(duration.base)} style={styles.detail}>
            <EpisodeView
              {...episodeSel}
              embedded
              onOpenShow={() => {
                setSelected(episodeSel.show);
                setEpisodeSel(null);
              }}
            />
          </Animated.View>
        ) : selected ? (
          <ShowView key={selected} id={selected} embedded onOpenEpisode={(season, episode) => openEpisodeOf(selected, season, episode)} />
        ) : null
      }
      placeholder="Pick an episode to see it here."
    />
  );
}

const countdownBadge = (days: number) => (days <= 0 ? 'Today' : days === 1 ? 'Tomorrow' : `${days} days`);

type ShowProps = { show: Show; /** Set while its tick holds, and while it says it's finished. */ phase?: Phase; selected: boolean; onOpen: () => void };

/** Where the show's next episode stands: its write, how that's going, and its tick. */
function useShowTick(s: Show, phase?: Phase) {
  const ep = s.next_episode!;
  const write = episodeWrite(useOutbox(), s.tmdb_id, ep.season_number, ep.episode_number);
  const save = useSaveState(write);
  const tick = tickOf(save, phase);
  return { ep, write: phase ? undefined : write, save, tick, percent: percentWith(s, tick !== 'idle') };
}

function ShowTile({ show: s, phase, selected, onOpen, width }: ShowProps & { width: number }) {
  const { ep, percent } = useShowTick(s, phase);
  return (
    <PosterTile
      width={width}
      poster={s.poster_path}
      title={s.title ?? ''}
      kind="tv"
      tmdbId={s.tmdb_id}
      badge={phase === 'done' ? 'All caught up' : episodeCode(ep.season_number, ep.episode_number)}
      percent={percent}
      selected={selected}
      onPress={onOpen}
    />
  );
}

/**
 * A show's next episode with its tick. Ticked, the tick draws and the bar
 * fills; when the reply lands the next episode rolls into the same card, or
 * "All caught up" before the card leaves.
 */
function ShowCard({ show: s, phase, selected, onOpen, onTick }: ShowProps & { onTick: () => void }) {
  const { colors } = useTheme();
  const { ep, write, save, tick, percent } = useShowTick(s, phase);
  const code = episodeCode(ep.season_number, ep.episode_number);
  const hides = useHides();
  const badge = episodeBadge(ep);
  const more = (s.remaining_episodes ?? 0) - 1;
  const done = phase === 'done';
  const failed = tick === 'idle' && save === 'failed';
  const line = done ? 'Moving to Caught up' : tick !== 'idle' ? savedText(save, tick) : [nameAfterCode(ep, hides), runtimeText(ep.runtime)].filter(Boolean).join(' · ');
  return (
    <MediaCard
      poster={s.poster_path}
      title={s.title ?? ''}
      kind="tv"
      tmdbId={s.tmdb_id}
      selected={selected}
      onPress={onOpen}
      percent={percent}
      write={write}
      accessibilityLabel={done ? `${s.title}, all caught up` : `${s.title}, next ${code}${failed ? ", didn't save" : tick !== 'idle' ? `, ${savedText(save, tick).toLowerCase()}` : ''}`}
      right={<TickButton state={tick} label={`Mark ${code} watched`} focusKey={RULES.key(s)} onPress={onTick} />}
    >
      <Text variant="caption" numberOfLines={1} style={{ color: colors.accentYours, textTransform: 'uppercase', letterSpacing: 0.5 }}>
        {s.title}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 6 }}>
        <Roll text={done ? 'All caught up' : code} variant="title" num />
        <Roll text={more > 0 && !done ? `+${more}` : ''} variant="muted" num />
      </View>
      {failed ? (
        <SaveLine item={write} />
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {badge && tick === 'idle' ? <Badge text={badge} /> : null}
          <Roll text={line} variant="muted" numberOfLines={1} />
        </View>
      )}
    </MediaCard>
  );
}

function EpisodeCard({ ep, today, selected, onOpen }: { ep: Episode; today: string; selected: boolean; onOpen: () => void }) {
  const { colors } = useTheme();
  const hides = useHides();
  const badge = episodeBadge(ep);
  const days = daysUntil(ep.air_date ?? today, today);
  return (
    <MediaCard
      poster={ep.poster_path}
      title={ep.show_title ?? ''}
      kind="tv"
      tmdbId={ep.tmdb_id}
      selected={selected}
      onPress={onOpen}
      accessibilityLabel={`${ep.show_title}, ${episodeCode(ep.season_number, ep.episode_number)}, ${shortDay(ep.air_date ?? today)}`}
      right={<Countdown days={days} />}
    >
      <Text variant="caption" numberOfLines={1} style={{ color: colors.accentYours, textTransform: 'uppercase', letterSpacing: 0.5 }}>
        {ep.show_title}
      </Text>
      <Text variant="title" num>
        {episodeCode(ep.season_number, ep.episode_number)}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {badge ? <Badge text={badge} /> : null}
        <Text variant="muted" numberOfLines={1} style={{ flexShrink: 1 }}>
          {[ep.name ? nameAfterCode(ep, hides) : 'TBA', runtimeText(ep.runtime)].filter(Boolean).join(' · ')}
        </Text>
      </View>
    </MediaCard>
  );
}

const styles = StyleSheet.create({ detail: { flex: 1 } });
