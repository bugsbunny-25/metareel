import { useDetailScroll } from '@/layout/root-header';
import { useMutation } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, View } from 'react-native';

import { ApiError, unwrap } from '@/api/client';
import type { components } from '@/api/schema';
import { api } from '@/auth/session';
import { Button } from '@/components/Button';
import { Roll } from '@/components/Roll';
import { FoldRow } from '@/components/FoldRow';
import { Panel, PANEL_GAP } from '@/components/Screen';
import { CHROME_MAX_SCALE, Text } from '@/components/Text';
import { TitleRow } from '@/components/TitleRow';
import { FormatLogo } from '@/components/FormatLogo';
import { LoadError } from '@/components/LoadError';
import { useMyTitle, useSubscriptions, useWatch } from '@/data/queries';
import { useTabBarSpace } from '@/layout/tab-bar-space';
import { usePosterTag } from '@/layout/PosterTransition';
import { offerRelog, openEpisode, openTitle } from '@/lib/actions';
import { useWhileFocused } from '@/lib/follow';
import { useListChanges } from '@/lib/list-changes';
import { episodeCode, formatMoney, starText } from '@/lib/format';
import { queryClient } from '@/query/client';
import { fromUTC } from '@/log/zones';
import { DIMENSIONS, HDRS, OTHER_MEDIA, PLANS, RESOLUTIONS, SCREENINGS } from '@/log/form';
import { useTheme } from '@/theme';

type Fact = { key: string; value: string; accent?: boolean; formats?: Format[]; named?: boolean };
const NOTES = 'notes';
const FACTS = { key: (f: Fact) => f.key, same: (a: Fact, b: Fact) => a.value === b.value, tail: true, fold: true };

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
      void queryClient.invalidateQueries();
      if (onDeleted) onDeleted();
      else if (!embedded) router.back();
    },
    onError: () => Alert.alert("Couldn't delete", 'Deleting needs a connection. Try again when you are online.'),
  });

  const subs = useSubscriptions();
  // An edit is made on the log sheet over this page: its changes play when you're back.
  const e = useWhileFocused(w.data);
  const place = e
    ? [e.venue_name_at_watch, e.venue_city_at_watch].filter(Boolean).join(', ') ||
      (e.venue_kind === 'physical' ? 'At home' : e.venue_kind === 'other' ? 'Elsewhere' : '')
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
  // Every line the watch has. After an edit, changed ones roll, a new one opens its own space.
  const facts: Fact[] = [];
  const line = (key: string, value?: string | null | false, accent = false) => value && facts.push({ key, value, accent });
  const badges = (key: string, list: Format[], named = false) => list.length && facts.push({ key, value: list.map((f) => f.label).join(', '), formats: list, named });
  if (e) {
    line('Watched', watchedText(e));
    line('Rating', starText(e.rating), true);
    line('Liked', e.liked && '♥', true);
    line('Rewatch', e.is_rewatch && `#${e.watch_number}`);
    line('Where', place);
    line('Seat', e.seat);
    line('Screening', screening);
    line('Q&A', e.with_qa && 'With a Q&A or introduction');
    badges('Format', cinemaFormats);
    line(e.venue_kind === 'broadcast' ? 'Channel' : 'Service', e.provider_name);
    line('Plan', label(PLANS, e.monetization));
    if (discs.length) badges('Disc', discs, true);
    else line('Media', label(OTHER_MEDIA, e.media));
    badges('Label', labels, true);
    line('Edition', e.edition);
    line('Device', e.device);
    line('Covered by', plan, true);
    line('Face value', money(e.face_value_minor));
    line(plan ? 'Paid on top' : 'Paid', money(e.price_minor));
    line('Booking fees', !!e.fees_minor && money(e.fees_minor));
    line('Snacks', !!e.concessions_minor && money(e.concessions_minor));
    line('Tickets', (e.tickets_count ?? 0) > 1 && String(e.tickets_count));
    line('Booked through', e.booking_source);
    line('Picture', picture);
    line('Sound', e.audio_format);
    line('Language', languages);
    line('Aspect ratio', aspect);
    line('Tags', e.tags?.join(', '));
    line(NOTES, e.notes);
  }
  const { shown, motion } = useListChanges(facts, FACTS);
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
          <TitleRow
            poster={e.poster_path ?? t.data?.title?.poster_path}
            sharedTag={e.subject_kind === 'episode' ? undefined : tag}
            title={e.title ?? t.data?.title?.title ?? ''}
            kind={e.tmdb_kind}
            tmdbId={e.tmdb_id}
            subtitle={e.subject_kind === 'episode' ? episodeCode(e.season_number, e.episode_number) : (e.release_date ?? '').slice(0, 4)}
            onPress={() =>
              e.subject_kind === 'episode' && e.season_number != null && e.episode_number != null
                ? openEpisode(e.tmdb_id ?? '', e.season_number, e.episode_number)
                : openTitle({
                    kind: e.tmdb_kind ?? 'movie',
                    id: e.tmdb_id ?? '',
                    title: e.title ?? undefined,
                    poster: e.poster_path ?? t.data?.title?.poster_path,
                    tag,
                  })
            }
          />
          <Panel>
            {shown.map((f) => (
              <FoldRow key={f.key} id={f.key} motion={motion} gap={PANEL_GAP}>
                {f.formats ? (
                  <Badges label={f.key} formats={f.formats} named={f.named} />
                ) : f.key === NOTES ? (
                  <Text style={{ marginTop: 6 }}>{f.value}</Text>
                ) : (
                  <Line label={f.key} value={f.value} accent={f.accent} />
                )}
              </FoldRow>
            ))}
          </Panel>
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

function Line({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={styles.line}>
      <Text variant="muted">{label}</Text>
      <Roll text={value} style={[{ textAlign: 'right' }, accent && { color: colors.accentYours }]} containerStyle={{ flex: 1 }} />
    </View>
  );
}

/**
 * Formats as their logos on dark plates (the label when there is no logo),
 * like the web's FormatBadge; a disc or label also gets its name, since
 * those logos (a Criterion "C") don't say it.
 */
function Badges({ label: name, formats, named }: { label: string; formats: Format[]; named?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={styles.line}>
      <Text variant="muted">{name}</Text>
      <View style={styles.badges} accessible accessibilityLabel={`${name}: ${formats.map((f) => f.label).join(', ')}`}>
        {formats.map((f) =>
          f.logo_url && named ? (
            <View key={f.slug} style={styles.named}>
              <FormatLogo url={f.logo_url} mono={f.logo_display === 'mono'} height={18} maxWidth={64} />
              <Text>{f.label}</Text>
            </View>
          ) : f.logo_url ? (
            <FormatLogo key={f.slug} url={f.logo_url} mono={f.logo_display === 'mono'} height={18} maxWidth={84} />
          ) : (
            <View key={f.slug} style={[styles.textBadge, { backgroundColor: colors.bgElevated }]}>
              <Text variant="label" style={{ fontSize: 13 }} maxFontSizeMultiplier={CHROME_MAX_SCALE}>
                {f.label}
              </Text>
            </View>
          ),
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  badges: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 6 },
  named: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  textBadge: { paddingHorizontal: 8, height: 26, borderRadius: 8, borderCurve: 'continuous', justifyContent: 'center' },
  line: { flexDirection: 'row', gap: 12, minHeight: 30, alignItems: 'center' },
  buttons: { gap: 10 },
});
