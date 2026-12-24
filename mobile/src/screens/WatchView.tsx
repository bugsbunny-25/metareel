import { useDetailScroll } from '@/layout/root-header';
import { useMutation } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, View } from 'react-native';

import { ApiError, unwrap } from '@/api/client';
import type { components } from '@/api/schema';
import { api } from '@/auth/session';
import { Button } from '@/components/Button';
import { LoadError } from '@/components/LoadError';
import { Text } from '@/components/Text';
import { type Fact, WatchTicket } from '@/components/WatchTicket';
import { useMyTitle, useSubscriptions, useWatch } from '@/data/queries';
import { useTabBarSpace } from '@/layout/tab-bar-space';
import { usePosterTag } from '@/layout/PosterTransition';
import { offerRelog, openEpisode, openTitle } from '@/lib/actions';
import { useWhileFocused } from '@/lib/follow';
import { episodeCode, formatMoney, starText } from '@/lib/format';
import { queryClient } from '@/query/client';
import { fromUTC } from '@/log/zones';
import { DIMENSIONS, HDRS, OTHER_MEDIA, PLANS, RESOLUTIONS, SCREENINGS } from '@/log/form';
import { useTheme } from '@/theme';

type Format = NonNullable<components['schemas']['WatchEntry']['formats']>[number];

const label = (list: readonly (readonly [string, string])[], v?: string | null) => (v ? (list.find(([k]) => k === v)?.[1] ?? v) : '');

/**
 * When a watch happened, in the zone it was filed in (a cinema abroad shows
 * its local time), as precisely as it was logged.
 */
export function watchedText(e: { ended_at?: string; tz?: string | null; time_precision?: string; watched_on?: string }): string {
  if (e.time_precision === 'year') return (e.watched_on ?? '').slice(0, 4);
  if (e.time_precision === 'month' && e.watched_on)
    return new Date(`${e.watched_on}T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  if (e.time_precision === 'day' && e.watched_on) return new Date(`${e.watched_on}T12:00:00`).toLocaleDateString(undefined, { dateStyle: 'medium' });
  const d = fromUTC(e.ended_at);
  if (!d) return '';
  const opts: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' };
  try {
    return d.toLocaleString(undefined, e.tz ? { ...opts, timeZone: e.tz } : opts);
  } catch {
    return d.toLocaleString(undefined, opts);
  }
}

/** The day and the time apart, as precisely as they were logged. */
function watchedParts(e: Parameters<typeof watchedText>[0]): { date: string; time: string } {
  const d = fromUTC(e.ended_at);
  if ((e.time_precision ?? 'minute') !== 'minute' || !d) return { date: watchedText(e), time: '' };
  const parts = (zone: { timeZone?: string }) => ({
    date: d.toLocaleDateString(undefined, { dateStyle: 'medium', ...zone }),
    time: d.toLocaleTimeString(undefined, { timeStyle: 'short', ...zone }),
  });
  try {
    return parts(e.tz ? { timeZone: e.tz } : {});
  } catch {
    return parts({});
  }
}

const NTH = ['First', 'Second', 'Third'];
const nth = (n?: number) => (!n ? '' : (NTH[n - 1] ?? `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`));

const KINDS: Record<string, string> = { theater: 'Cinema', streaming: 'Streaming', physical: 'Disc or media', broadcast: 'TV broadcast', other: 'Elsewhere' };

/**
 * One watch from the diary: what, when, where; edit or delete it. Beside the
 * diary (`embedded`), a delete calls `onDeleted` so the list clears its
 * selection; on its own screen it goes back.
 */
export function WatchView({ id, embedded, onDeleted }: { id: string; embedded?: boolean; onDeleted?: () => void }) {
  const tag = usePosterTag()('watch', id);
  const { colors, gutter } = useTheme();
  const barSpace = useTabBarSpace();
  const detail = useDetailScroll(embedded);
  const w = useWatch(Number(id));
  // One watch carries no title or poster (the diary list joins them in).
  const t = useMyTitle(w.data?.tmdb_kind ?? 'movie', w.data?.tmdb_id ?? '', !!w.data);
  const del = useMutation({
    mutationFn: async () => unwrap(await api.DELETE('/api/v1/me/watches/{id}', { params: { path: { id: Number(id) } } })),
    onSuccess: () => {
      if (w.data) offerRelog('Watch deleted', w.data, w.data.title || t.data?.title?.title, w.data.poster_path || t.data?.title?.poster_path);
      if (onDeleted) onDeleted();
      else if (!embedded) router.back();
      // Not the deleted watch: this page would show "not found" as it leaves.
      void queryClient.invalidateQueries({ predicate: (q) => !(q.queryKey[0] === 'watch' && q.queryKey[1] === Number(id)) });
    },
    onError: () => Alert.alert("Couldn't delete", 'Deleting needs a connection. Try again when you are online.'),
  });

  const subs = useSubscriptions();
  // An edit is made on the log sheet over this page: its changes play when you're back.
  const e = useWhileFocused(w.data);
  const place = e
    ? [e.venue_name_at_watch, e.venue_city_at_watch].filter(Boolean).join(', ') ||
      ''
    : '';
  const plan = e?.subscription_id ? (subs.data?.subscriptions ?? []).find((s) => s.id === e.subscription_id)?.plan : null;
  const money = (m?: number | null) => (m != null ? formatMoney(m, e?.currency) : '');
  const formats = e?.formats ?? [];
  const cinemaFormats = formats.filter((f) => f.category !== 'disc' && f.category !== 'label');
  const discs = formats.filter((f) => f.category === 'disc');
  const labels = formats.filter((f) => f.category === 'label');
  const screening = e?.screening_type && e.screening_type !== 'regular' ? [label(SCREENINGS, e.screening_type), e.event_name].filter(Boolean).join(' · ') : '';
  const picture = e
    ? [
        label(DIMENSIONS, e.dimension),
        label(RESOLUTIONS, e.resolution),
        e.hdr && e.hdr !== 'none' ? label(HDRS, e.hdr) : '',
        e.frame_rate ? `${e.frame_rate} fps` : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : '';
  const aspect = e ? [e.content_aspect_ratio_text, e.content_aspect_variable ? 'variable' : ''].filter(Boolean).join(', ') : '';
  const languages = e ? [e.audio_language, e.subtitle_language ? `${e.subtitle_language} subtitles` : ''].filter(Boolean).join(' · ') : '';
  // Every fact the watch has, none that it hasn't.
  const facts: Fact[] = [];
  const line = (key: string, value?: string | null | false) => value && facts.push({ key, value });
  const badges = (key: string, list: Format[]) => list.length && facts.push({ key, value: list.map((f) => f.label).join(', '), formats: list });
  if (e) {
    const when = watchedParts(e);
    line('Date', when.date);
    line('Time', when.time);
    line('Seat', e.seat);
    badges('Format', cinemaFormats);
    line(plan ? 'Paid on top' : 'Paid', money(e.price_minor));
    line('Watch', nth(e.watch_number));
    line('Covered by', plan);
    line('Face value', money(e.face_value_minor));
    line('Booking fees', !!e.fees_minor && money(e.fees_minor));
    line('Snacks', !!e.concessions_minor && money(e.concessions_minor));
    line('Tickets', (e.tickets_count ?? 0) > 1 && String(e.tickets_count));
    line('Booked through', e.booking_source);
    line('Screening', screening);
    line('Q&A', e.with_qa && 'With a Q&A or introduction');
    line(e.venue_kind === 'broadcast' ? 'Channel' : 'Service', e.provider_name);
    line('Plan', label(PLANS, e.monetization));
    if (discs.length) badges('Disc', discs);
    else line('Media', label(OTHER_MEDIA, e.media));
    badges('Label', labels);
    line('Edition', e.edition);
    line('Device', e.device);
    line('Picture', picture);
    line('Sound', e.audio_format);
    line('Language', languages);
    line('Aspect ratio', aspect);
    line('Tags', e.tags?.join(', '));
  }
  const title = e?.title ?? t.data?.title?.title ?? '';
  const poster = e?.poster_path ?? t.data?.title?.poster_path;
  const isEpisode = e?.subject_kind === 'episode';
  const open = () =>
    isEpisode && e?.season_number != null && e.episode_number != null
      ? openEpisode(e.tmdb_id ?? '', e.season_number, e.episode_number)
      : openTitle({ kind: e?.tmdb_kind ?? 'movie', id: e?.tmdb_id ?? '', title: title || undefined, poster, tag });
  return (
    <ScrollView
      style={{ backgroundColor: colors.bgCanvas }}
      contentInsetAdjustmentBehavior={detail.contentInsetAdjustmentBehavior}
      contentContainerStyle={{ padding: gutter.compact, paddingTop: detail.paddingTop ?? gutter.compact, paddingBottom: gutter.compact + barSpace, gap: 16 }}
    >
      {!e ? (
        w.isError || w.fetchStatus === 'paused' ? (
          w.error instanceof ApiError && w.error.status === 404 ? (
            <Text variant="muted">This watch isn&apos;t in your diary any more.</Text>
          ) : (
            <LoadError message="Couldn't load this watch. It needs a connection." busy={w.isFetching} onRetry={() => w.refetch()} />
          )
        ) : (
          <ActivityIndicator color={colors.textMuted} />
        )
      ) : (
        <>
          <WatchTicket
            paper={e.venue_kind === 'theater'}
            kicker={KINDS[e.venue_kind ?? ''] ?? 'Watched'}
            title={title}
            under={isEpisode ? episodeCode(e.season_number, e.episode_number) : (e.release_date ?? t.data?.title?.release_date ?? '').slice(0, 4)}
            poster={poster}
            sharedTag={isEpisode ? undefined : tag}
            stars={starText(e.rating)}
            liked={!!e.liked}
            facts={facts}
            place={place}
            notes={e.notes ?? ''}
            onOpen={open}
          />
          <View style={styles.buttons}>
            <Button
              title="Edit"
              kind="quiet"
              onPress={() => router.push({ pathname: '/log', params: { kind: e.tmdb_kind ?? 'movie', id: e.tmdb_id ?? '', watchId: String(e.id) } })}
            />
            <Button
              title="Delete"
              kind="quiet"
              busy={del.isPending}
              onPress={() =>
                Alert.alert('Delete this watch?', "It is removed from your diary, and the title's rating and watch count are updated.", [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Delete', style: 'destructive', onPress: () => del.mutate() },
                ])
              }
            />
          </View>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({ buttons: { gap: 10 } });
