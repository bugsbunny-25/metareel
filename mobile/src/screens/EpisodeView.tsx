import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { ArtworkBlur, useArtworkBlur } from '@/components/ArtworkBlur';
import { ArtworkFade } from '@/components/ArtworkFade';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Badge } from '@/components/Media';
import { RatingLogo } from '@/components/RatingLogo';
import { Top10Badge } from '@/components/Top10Badge';
import { providerName } from '@/data/scope';
import { useTop10Of } from '@/data/top10now';
import { Roll } from '@/components/Roll';
import { SaveLine } from '@/components/SaveLine';
import { Panel } from '@/components/Screen';
import { LoadError } from '@/components/LoadError';
import { Text } from '@/components/Text';
import { episodeBadge, localDay } from '@/data/collections';
import { useEpisode, useMyTitle, useTitleOverview } from '@/data/queries';
import { detailsHidden, episodeName } from '@/data/spoilers';
import { useHides } from '@/data/use-hides';
import { useDetailScroll } from '@/layout/root-header';
import { useTabBarSpace } from '@/layout/tab-bar-space';
import { useWindowClass } from '@/layout/window-class';
import { markEpisode, openLog, openTitle } from '@/lib/actions';
import { episodeCode, runtimeText, shortDay, starText, tmdbImage } from '@/lib/format';
import { heroArt } from '@/lib/hero-art';
import { selectionHaptic } from '@/lib/haptics';
import { arriving, duration, useReduceMotion } from '@/lib/motion';
import { episodeWrite, useOutbox } from '@/offline';
import { useSaveState } from '@/offline/save-state';
import { onArtwork, pictureColors, useTheme } from '@/theme';

import { watchedText } from './WatchView';

/** P8: what comes in where something else stood. */
const settle = duration.base;
/** The text on the picture is always light, so what is under it is always dark. */
const SCRIM = pictureColors.bgCanvas;

/**
 * One episode: its still, the show, name, air date, runtime and TMDB score,
 * the synopsis, who directed and wrote it, its guest cast, and your watches
 * of it, with Log and Mark watched.
 */
export function EpisodeView({
  show,
  season,
  episode,
  embedded,
  onOpenShow,
}: {
  show: string;
  season: number;
  episode: number;
  embedded?: boolean;
  /** Beside a list: show the whole series in the same pane instead of pushing it. */
  onOpenShow?: () => void;
}) {
  const { colors, gutter, radius } = useTheme();
  const barSpace = useTabBarSpace();
  const detail = useDetailScroll(embedded);
  const wide = useWindowClass() !== 'compact';
  const q = useEpisode(show, season, episode);
  const top = useTop10Of('tv', show); // the show's place in a Top 10 today
  const write = episodeWrite(useOutbox(), show, season, episode);
  const save = useSaveState(write);
  const pending = save === 'saving' || save === 'waiting';
  const reduced = useReduceMotion();
  const d = q.data;
  const viewShow = () => (onOpenShow ? onOpenShow() : openTitle({ kind: 'tv', id: show, title: d?.show?.title }));
  const e = d?.episode;
  const title = d?.show?.title ?? '';
  const today = localDay(); // the device's day: tomorrow's episode isn't aired yet at 8 pm west of UTC
  const aired = !!e?.air_date && e.air_date <= today;
  const seen = d?.watches?.length ?? 0;
  const watched = seen > 0;
  // The first watch made here opens its own panel; one that was there is just there.
  const [wasEmpty, setWasEmpty] = useState(false);
  if (d && !watched && !pending && !wasEmpty) setWasEmpty(true);
  const newest = d?.watches?.[0];
  // Not seen yet: its picture, description and guest stars wait for a watch, or for Show, until you leave.
  const hides = useHides();
  const [shown, setShown] = useState(false);
  const blurred = useArtworkBlur();
  const veiled = !!e && !shown && !watched && !pending && detailsHidden({ watch_count: seen }, hides);
  const hasMore = !!(e?.still_path || e?.overview || e?.guest_stars?.length);
  const mine = useMyTitle('tv', show);
  const art = heroArt(useTitleOverview('tv', show), mine.data?.title?.backdrop_path, mine);
  const own = veiled ? null : tmdbImage(e?.still_path, 'w780');
  const still = own ?? tmdbImage(art, 'w780') ?? tmdbImage(d?.show?.poster_path, 'w780');
  // What was hidden fades in; what was there from the start is just there.
  const [veiledOnce, setVeiledOnce] = useState(false);
  if (veiled && !veiledOnce) setVeiledOnce(true);
  const badge = e ? episodeBadge(e) : null;
  const meta = e
    ? [
        e.air_date ? shortDay(e.air_date) : 'Air date TBA',
        runtimeText(e.runtime),
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  return (
    <ScrollView
      style={{ backgroundColor: colors.bgCanvas }}
      contentInsetAdjustmentBehavior={detail.contentInsetAdjustmentBehavior}
      contentContainerStyle={{
        padding: gutter.compact,
        paddingTop: detail.paddingTop ?? gutter.compact,
        gap: 16,
        paddingBottom: 40 + barSpace,
        width: '100%',
        maxWidth: 760,
        alignSelf: 'center',
      }}
    >
      {!q.data && (q.isError || q.fetchStatus === 'paused') ? (
        <LoadError message="Couldn't load this episode. It needs a connection." busy={q.isFetching} onRetry={() => q.refetch()} />
      ) : q.isPending ? (
        <ActivityIndicator color={colors.textMuted} />
      ) : null}
      {d && e ? (
        <>
          <View style={[styles.still, { borderRadius: radius.hero, borderCurve: 'continuous', backgroundColor: colors.bgSurface }]}>
            {still ? <Image source={{ uri: still }} style={StyleSheet.absoluteFill} contentFit="cover" transition={settle} accessible={false} /> : null}
            {still && blurred ? <ArtworkBlur key={still} uri={still} at={0.7} /> : null}
            <ArtworkFade color={SCRIM} stops={[[0, 0.1], [0.45, 0.35], [1, 0.9]]} />
            <View style={styles.stillText}>
              <Pressable onPress={viewShow} accessibilityRole="link" hitSlop={6}>
                <Text variant="caption" style={{ color: colors.accentYours, textTransform: 'uppercase', letterSpacing: 0.6 }}>
                  {title} ›
                </Text>
              </Pressable>
              <Text variant="caption" num style={{ color: onArtwork }}>
                {episodeCode(season, episode)}
              </Text>
              <Text variant={wide ? 'display' : 'title'} accessibilityRole="header" style={{ color: onArtwork }}>
                {episodeName({ episode_number: episode, name: e.name, watch_count: pending ? 1 : seen }, hides)}
              </Text>
            </View>
          </View>

          <View style={{ gap: 10 }}>
            <View style={styles.metaRow}>
              {badge ? <Badge text={badge} /> : null}
              <Text variant="muted" num style={{ flexShrink: 1 }}>
                {meta}
              </Text>
              {e.vote_count ? (
                <View style={styles.score} accessible accessibilityLabel={`TMDB ${e.vote_average?.toFixed(1)}`}>
                  <RatingLogo source="tmdb" height={15} />
                  <Text variant="label" num>
                    {e.vote_average?.toFixed(1)}
                  </Text>
                </View>
              ) : null}
            </View>
            {top ? (
              <View style={styles.top10} accessible accessibilityLabel={`Number ${top.rank} in shows today on ${providerName(top.provider)}`}>
                <Top10Badge size={22} />
                <Text variant="label">No. {top.rank} in shows today</Text>
                <Text variant="muted">on {providerName(top.provider)}</Text>
              </View>
            ) : null}
            {!d.live ? <Text variant="caption">Showing what&apos;s saved; TMDB couldn&apos;t be reached for the rest.</Text> : null}
            <View style={styles.actions}>
              {aired ? (
                <>
                  <Button grow title="Log" onPress={() => openLog({ kind: 'tv', id: show, title, poster: d.show?.poster_path, season, episode })} />
                  <Button
                    grow
                    kind="quiet"
                    title={watched || pending ? `Watched ${Math.max(seen, 1)}×` : 'Mark watched'}
                    saving={pending}
                    back={save === 'failed'}
                    // Watched: opens the latest watch (watches come newest first), where
                    // it can be edited or deleted; "Your watches" below lists the rest.
                    accessibilityLabel={watched || pending ? `Watched ${seen <= 1 ? 'once' : `${seen} times`}` : undefined}
                    accessibilityHint={watched && !pending ? 'Opens your latest watch' : undefined}
                    disabled={pending}
                    onPress={() =>
                      watched
                        ? router.push({ pathname: '/watch/[id]', params: { id: String(d.watches![0].id) } })
                        : markEpisode(show, title, season, episode)
                    }
                  />
                </>
              ) : null}
              <Button grow kind="quiet" title="View whole show" onPress={viewShow} />
            </View>
            {save === 'waiting' ? <Text variant="caption">Waiting to sync</Text> : null}
            <SaveLine item={write} reason />
          </View>

          {veiled && hasMore ? (
            <Panel>
              <View style={styles.veil}>
                <View style={styles.veilText}>
                  <Text variant="label">Hidden until you’ve watched</Text>
                  <Text variant="muted">Picture, description and guest stars</Text>
                </View>
                <Button
                  kind="quiet"
                  title="Show"
                  icon={<Icon name="eye" size={18} color={colors.textPrimary} />}
                  accessibilityLabel="Show the picture, description and guest stars"
                  onPress={() => {
                    selectionHaptic();
                    setShown(true);
                  }}
                />
              </View>
            </Panel>
          ) : null}
          {e.overview && !veiled ? (
            <Animated.View entering={veiledOnce ? FadeIn.duration(settle) : undefined}>
              <Panel>
                <Text>{e.overview}</Text>
              </Panel>
            </Animated.View>
          ) : null}

          {e.directors?.length || e.writers?.length ? (
            <Panel>
              {e.directors?.length ? <Fact label={e.directors.length > 1 ? 'Directors' : 'Director'} value={e.directors.join(', ')} /> : null}
              {e.writers?.length ? <Fact label={e.writers.length > 1 ? 'Writers' : 'Writer'} value={e.writers.join(', ')} /> : null}
            </Panel>
          ) : null}

          {e.guest_stars?.length && !veiled ? (
            <Animated.View entering={veiledOnce ? FadeIn.duration(settle) : undefined} style={{ gap: 10 }}>
              <Text variant="caption" style={styles.eyebrow}>
                Guest stars
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12 }}>
                {e.guest_stars.map((g) => (
                  <View key={g.id} style={{ width: 84, gap: 4 }} accessible accessibilityLabel={`${g.name}${g.character ? ` as ${g.character}` : ''}`}>
                    <View style={[styles.face, { backgroundColor: colors.bgElevated }]}>
                      {g.profile_path ? (
                        <Image source={{ uri: tmdbImage(g.profile_path, 'w185')! }} style={StyleSheet.absoluteFill} contentFit="cover" accessible={false} />
                      ) : (
                        <Text variant="caption">
                          {(g.name ?? '')
                            .split(' ')
                            .map((w) => w[0])
                            .join('')
                            .slice(0, 2)}
                        </Text>
                      )}
                    </View>
                    <Text variant="label" numberOfLines={2} style={{ fontSize: 13, lineHeight: 17 }}>
                      {g.name}
                    </Text>
                    {g.character ? (
                      <Text variant="caption" numberOfLines={2}>
                        {g.character}
                      </Text>
                    ) : null}
                  </View>
                ))}
              </ScrollView>
            </Animated.View>
          ) : null}

          {watched || pending ? (
            <Panel title="Your watches" entering={wasEmpty ? arriving(reduced) : undefined}>
              {/* The newest line is the queued watch until the server has it, then rolls to the real one. */}
              {!newest ? (
                <WatchLine key="newest" text="Just now" rating={write?.meta?.rating as number | null} />
              ) : (
                d.watches!.map((w, i) => (
                  <WatchLine key={i ? w.id : 'newest'} text={watchedText(w)} rating={w.rating} liked={w.liked} onPress={() => router.push({ pathname: '/watch/[id]', params: { id: String(w.id) } })} />
                ))
              )}
            </Panel>
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}

function WatchLine({ text, rating, liked, onPress }: { text: string; rating?: number | null; liked?: boolean; onPress?: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined} style={({ pressed }) => [styles.watch, { opacity: pressed ? 0.7 : 1 }]}>
      <Roll text={text} containerStyle={{ flex: 1 }} />
      {rating ? <Text style={{ color: colors.accentYours }}>{starText(rating)}</Text> : null}
      {liked ? <Text style={{ color: colors.accentYours }}>♥</Text> : null}
    </Pressable>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.fact}>
      <Text variant="caption" style={{ width: 90 }}>
        {label}
      </Text>
      <Text style={{ flex: 1 }}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  still: { aspectRatio: 16 / 9, overflow: 'hidden', justifyContent: 'flex-end' },
  stillText: { padding: 16, gap: 2 },
  top10: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  score: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  eyebrow: { textTransform: 'uppercase', letterSpacing: 1.2 },
  face: { width: 84, height: 112, borderRadius: 10, borderCurve: 'continuous', overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  watch: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 36 },
  veil: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  veilText: { flexGrow: 1, flexShrink: 1, flexBasis: 160, gap: 2 },
  fact: { flexDirection: 'row', gap: 12, alignItems: 'baseline' },
});
