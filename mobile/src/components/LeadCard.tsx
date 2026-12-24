import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, View } from 'react-native';

import { choosePick, LEAD_RULES, leadPicks, NEW_VISIT, passOver, type Pick, pickFacts } from '@/data/lead';
import { pressPrefetch, prefetchTitle } from '@/data/prefetch';
import { usePreferences, useShowQueue, useTitleOverview, useWatchlist, useWatchlistInsights } from '@/data/queries';
import { savedText, tickOf } from '@/data/show-follow';
import { useHides } from '@/data/use-hides';
import { useWindowClass } from '@/layout/window-class';
import { openEpisode, openLog, openTitle } from '@/lib/actions';
import { announce } from '@/lib/announce';
import { type Phase, useFollow } from '@/lib/follow';
import { episodeCode, runtimeText, starText, tmdbImage } from '@/lib/format';
import { useToday } from '@/lib/today';
import { nowShowingProps, stopNowShowing, useNowShowing } from '@/nowshowing';
import { episodeWrite, type OutboxItem, titleWrite, useOutbox } from '@/offline';
import { useSaveState } from '@/offline/save-state';
import { useTheme } from '@/theme';

import { ArtworkFade } from './ArtworkFade';
import { Button } from './Button';
import { TickMark } from './Drawn';
import { Roll, RollSwap } from './Roll';
import { SaveLine, saveActions } from './SaveLine';
import { Settle, Skeleton, SkeletonGroup } from './Skeleton';
import { StarredText } from './StarredText';
import { Text } from './Text';

/** After this long away, Tonight starts over and may offer what was passed over. */
const NEW_VISIT_AFTER_MS = 30 * 60_000;

/** Tonight's one answer: a thing to watch, why it was picked, Log and Something else. Nothing when there is nothing to suggest. */
export function LeadCard({ country }: { country: string }) {
  const { radius } = useTheme();
  const today = useToday();
  const now = useNowShowing();
  const queue = useShowQueue();
  const watchlist = useWatchlist();
  const insights = useWatchlistInsights(country, !!country, 'mine');
  const hides = useHides();
  const picks = leadPicks({ now, shows: queue.data?.shows, watchlist: watchlist.data?.titles, streaming: insights.data?.streaming_now, today, hides });
  // As they're drawn: a logged one shows your stars before it moves on.
  const follow = useFollow(useSteady(picks), useOutbox(), LEAD_RULES);

  const [visit, setVisit] = useVisit();
  const { pick, more } = choosePick(follow.shown, visit);
  // What the phone kept from last time is only a guess: the card holds on to a pick once it has been read again.
  const read = queue.isFetchedAfterMount && watchlist.isFetchedAfterMount && insights.isFetchedAfterMount;
  if (read && pick && pick.key !== visit.at) setVisit({ ...visit, at: pick.key });
  // The one after it, so its artwork is there when it rolls in.
  const next = pick && more ? choosePick(follow.shown, passOver(visit, pick.key)).pick : undefined;
  useEffect(() => {
    if (next) prefetchTitle(next.kind, next.id);
  }, [next?.kind, next?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const wide = useWindowClass() !== 'compact';
  const min = wide ? 280 : 232;
  const loading = !pick && (queue.isLoading || watchlist.isLoading || insights.isLoading);
  if (!pick && !loading) return null;
  return (
    <Settle
      loading={loading}
      skeleton={
        <SkeletonGroup>
          <Skeleton width="100%" height={min} radius={radius.hero} />
        </SkeletonGroup>
      }
    >
      {pick ? (
        <Card
          pick={pick}
          min={min}
          phase={follow.phase(pick.key)}
          held={follow.write(pick.key)}
          onElse={
            next
              ? () => {
                  setVisit(passOver(visit, pick.key));
                  announce(`${next.reason}. ${next.title}`);
                }
              : undefined
          }
        />
      ) : null}
    </Settle>
  );
}

function Card({ pick, min, phase, held, onElse }: { pick: Pick; min: number; phase?: Phase; held?: OutboxItem; onElse?: () => void }) {
  const { colors, radius } = useTheme();
  // It never gets shorter, so what is below stays put as picks change (large text can make one taller).
  const [height, setHeight] = useState(min);
  const target = { kind: pick.kind, id: pick.id, title: pick.title, poster: pick.poster, ...(pick.episode != null ? { season: pick.season, episode: pick.episode } : {}) };
  const items = useOutbox();
  const queued = pick.episode != null ? episodeWrite(items, pick.id, pick.season, pick.episode) : titleWrite(items, 'watch', pick.kind, pick.id);
  const write = queued ?? held;
  const save = useSaveState(queued);
  // Now showing ends with its log, before the server has it: it isn't saved until then.
  const tick = queued?.status === 'pending' ? 'saving' : tickOf(save, phase);
  const failed = tick === 'idle' && save === 'failed';
  const done = tick === 'idle' ? null : savedText(save, tick, ['Watched', pick.episode != null ? episodeCode(pick.season, pick.episode) : '', starText(write?.meta?.rating as number | null)].filter(Boolean).join(' '));
  return (
    <View
      onLayout={(e) => {
        const h = Math.ceil(e.nativeEvent.layout.height);
        if (h > height) setHeight(h);
      }}
      style={[styles.card, { minHeight: Math.max(min, height), backgroundColor: colors.bgSurface, borderRadius: radius.hero }]}
    >
      <Artwork pick={pick} />
      <Pressable
        {...(pick.episode == null ? pressPrefetch(pick.kind, pick.id) : null)}
        onPress={() => (pick.episode != null ? openEpisode(pick.id, pick.season!, pick.episode) : openTitle(target))}
        accessibilityRole="button"
        {...saveActions(failed ? write : undefined)}
        style={({ pressed }) => [styles.text, { opacity: pressed ? 0.75 : 1 }]}
      >
        <RollSwap id={`${pick.key}:${pick.why}:${pick.season}:${pick.episode}`} look={`${done} ${tick} ${failed}`} item={{ pick, done, tick, failed: failed ? write : undefined }}>
          {(words) => <Words {...words} />}
        </RollSwap>
      </Pressable>
      <View style={styles.actions}>
        <Button
          title={pick.why === 'now' ? 'Log it' : 'Log'}
          accessibilityLabel={`Log ${pick.title}${pick.episode != null ? ` ${episodeCode(pick.season, pick.episode)}` : ''}`}
          disabled={tick !== 'idle'}
          onPress={() => openLog(target)}
        />
        {pick.why === 'now' ? (
          // What you're watching is the answer; stopping it brings the next pick.
          <Button kind="quiet" title="Stop" accessibilityLabel={`Stop showing ${pick.title}`} onPress={() => void stopNowShowing()} />
        ) : onElse ? (
          <Button kind="quiet" title="Something else" onPress={onElse} />
        ) : null}
      </View>
    </View>
  );
}

/** Why it was picked, its name, and the facts (or what you just logged). */
function Words({ pick, done, tick, failed }: { pick: Pick; done: string | null; tick: 'idle' | 'saving' | 'saved'; failed?: OutboxItem }) {
  const { colors } = useTheme();
  const overview = useOverview(pick).data;
  const now = useNowShowing();
  const s = pick.why === 'now' && now ? nowShowingProps(now) : null;
  const facts = pickFacts(pick, {
    runtime: runtimeText(overview?.metadata?.runtime ?? pick.runtime),
    imdb: overview?.ratings?.imdb?.rating,
    now: s ? [s.venue, s.startLabel, s.endLabel].filter(Boolean).join(' · ') : undefined,
  });
  // Late facts just appear; only what you logged rolls over them.
  const [base, setBase] = useState(facts);
  if (!done && base !== facts) setBase(facts);
  return (
    <View style={{ gap: 2 }}>
      <Text variant="caption" style={{ color: colors.textPrimary, textTransform: 'uppercase', letterSpacing: 0.4 }}>
        {pick.reason}
      </Text>
      <Text variant="display" numberOfLines={2}>
        {pick.title}
      </Text>
      {failed ? (
        <SaveLine item={failed} />
      ) : (
        <View style={styles.line}>
          {done ? <TickMark state={tick} size={18} idle={null} /> : null}
          <Roll key={base} text={done ?? facts} num numberOfLines={1} look={(t) => <StarredText text={t} variant="body" />} />
        </View>
      )}
    </View>
  );
}

function useOverview(pick: Pick) {
  return useTitleOverview(pick.kind, pick.id, usePreferences().data?.country);
}

/** The title's wide artwork, else its poster, fading into the card. */
function Artwork({ pick }: { pick: Pick }) {
  const { colors, radius } = useTheme();
  const overview = useOverview(pick);
  // Until it's known which there is, neither: a poster would only flash.
  const path = overview.data?.metadata?.backdrop_path ?? (overview.isLoading ? null : pick.poster);
  return (
    <View style={[StyleSheet.absoluteFill, styles.art, { borderRadius: radius.hero }]}>
      <Image source={path ? { uri: tmdbImage(path, 'w780')! } : null} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="top" transition={250} accessible={false} />
      <ArtworkFade color={colors.bgSurface} stops={FADE} />
    </View>
  );
}

/** Solid enough under the reason line even when a long name pushes it up. */
const FADE = [
  [0, 0.05],
  [0.2, 0.6],
  [0.45, 0.82],
  [0.75, 0.94],
  [1, 1],
] as const;

/** One visit to Tonight: the app coming back after a while starts a new one. */
function useVisit() {
  const state = useState(NEW_VISIT);
  const setVisit = state[1];
  useEffect(() => {
    let left = 0;
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') left = Date.now();
      else if (s === 'active' && left && Date.now() - left > NEW_VISIT_AFTER_MS) setVisit(NEW_VISIT);
    });
    return () => sub.remove();
  }, [setVisit]);
  return state;
}

/** The same objects while nothing in them changed, as useFollow compares rows by identity. */
function useSteady(picks: Pick[]): Pick[] {
  const [kept, setKept] = useState(picks);
  if (JSON.stringify(kept) === JSON.stringify(picks)) return kept;
  setKept(picks);
  return picks;
}

const styles = StyleSheet.create({
  card: { justifyContent: 'flex-end', padding: 16, gap: 12, borderCurve: 'continuous' },
  art: { overflow: 'hidden', borderCurve: 'continuous' },
  text: { flexGrow: 1, justifyContent: 'flex-end' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
