import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { EmptyPage } from '@/components/EmptyPage';
import { LoadError } from '@/components/LoadError';
import { OpenLine } from '@/components/OpenLine';
import { Roll } from '@/components/Roll';
import { Stale } from '@/components/Stale';
import { CHROME_MAX_SCALE, Text } from '@/components/Text';
import { useDetailedStats } from '@/data/queries';
import { useTabBarSpace } from '@/layout/tab-bar-space';
import { findTitle, openTitle } from '@/lib/actions';
import { starText } from '@/lib/format';
import { ROLL_NUMBER } from '@/lib/motion';
import { usePersisted } from '@/lib/persisted';
import { RatingsChart } from '@/screens/diary-parts';
import { BarChart, BarList, Card, Duration, hours, MiniSegment, PeopleList, RankList, shortDuration } from '@/screens/stats-parts';
import { useTheme } from '@/theme';

export type StatsKind = 'tv' | 'movie';

const at = (day: string) => new Date(`${day}T12:00:00`);
const shortMonth = (ym: string) => at(`${ym}-15`).toLocaleDateString(undefined, { month: 'short' });
const shortDay = (d: string) => at(d).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' });
const weekOf = (d: string) => `Week of ${at(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;

/** A week's time in words: "45 minutes", "20 hours". */
export function plainTime(minutes: number): string {
  const [n, unit] = minutes > 0 && minutes < 60 ? [minutes, 'minute'] : [Math.round(minutes / 60), 'hour'];
  return `${n.toLocaleString()} ${unit}${n === 1 ? '' : 's'}`;
}

/**
 * Detailed statistics, shows or films: how long you watched this week, or in
 * the week you tap, then a line for everything else, each opening its panel
 * in place.
 */
export function StatsView({ initial }: { initial?: StatsKind }) {
  const [saved, setSaved] = usePersisted<StatsKind>('stats.kind', 'tv', ['tv', 'movie']);
  const [kind, setKindState] = useState<StatsKind>(initial ?? saved);
  const setKind = (k: StatsKind) => {
    setKindState(k);
    setSaved(k);
  };
  const { colors, gutter } = useTheme();
  const barSpace = useTabBarSpace();
  const q = useDetailedStats(kind);
  const s = q.data;
  const [period, setPeriod] = useState<'months' | 'years'>('months');
  const [measure, setMeasure] = useState<'time' | 'count'>('time');
  // The week tapped, by its Monday; none is this week. Taps show at once, other changes roll.
  const [week, setWeek] = useState<string>();
  const [taps, setTaps] = useState(0);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());

  // While the other kind loads, the old numbers stay: the words follow the numbers, not the tab.
  const shownKind = q.isPlaceholderData ? (kind === 'tv' ? 'movie' : 'tv') : kind;
  const tv = shownKind === 'tv';
  const nounOf = (n: number) => (tv ? 'episode' : 'movie') + (n === 1 ? '' : 's');
  const failed = (!s || q.isPlaceholderData) && (q.isError || q.fetchStatus === 'paused');

  const weeks = s?.trend?.weeks ?? [];
  const picked = weeks.findIndex((w) => w.label === week);
  const shown = picked >= 0 ? picked : weeks.length - 1;
  const read = weeks[shown];
  const weekName = (i: number) => (i === weeks.length - 1 ? 'This week' : weekOf(weeks[i].label ?? ''));
  const count = `${(read?.watches ?? 0).toLocaleString()} ${nounOf(read?.watches ?? 0)}`;

  const valueOf = (p: { minutes?: number; watches?: number }) => (measure === 'time' ? p.minutes : p.watches) ?? 0;
  const fmt = (n: number) => (measure === 'time' ? hours(n) : `${n.toLocaleString()} ${nounOf(n)}`);
  const line = (id: string, title: string, panel: React.ReactNode) => (
    <OpenLine
      key={id}
      title={title}
      open={open.has(id)}
      onToggle={() =>
        setOpen((o) => {
          const next = new Set(o);
          if (!next.delete(id)) next.add(id);
          return next;
        })
      }
    >
      {panel}
    </OpenLine>
  );
  const measures = (
    <MiniSegment
      options={[
        ['time', 'Watch time'],
        ['count', tv ? 'Episodes' : 'Movies'],
      ]}
      value={measure}
      onChange={setMeasure}
    />
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bgCanvas }}>
      <View style={{ paddingHorizontal: gutter.compact }}>
        <View style={[styles.segments, { borderBottomColor: colors.borderSubtle, width: '100%', maxWidth: 760 - 2 * gutter.compact, alignSelf: 'center' }]}>
          {(
            [
              ['tv', 'Shows'],
              ['movie', 'Movies'],
            ] as [StatsKind, string][]
          ).map(([k, label]) => (
            <Pressable
              key={k}
              onPress={() => setKind(k)}
              accessibilityRole="tab"
              accessibilityState={{ selected: kind === k }}
              style={[styles.segment, { borderBottomColor: kind === k ? colors.textPrimary : 'transparent' }]}
            >
              <Text
                variant="label"
                maxFontSizeMultiplier={CHROME_MAX_SCALE}
                style={{ color: kind === k ? colors.textPrimary : colors.textMuted, fontSize: 15, letterSpacing: 0.4, textTransform: 'uppercase' }}
              >
                {label}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ padding: gutter.compact, paddingBottom: 40 + barSpace, width: '100%', maxWidth: 760, alignSelf: 'center' }}
      >
        {failed ? (
          <LoadError message="Couldn't load your statistics. They need a connection." busy={q.isFetching} onRetry={() => q.refetch()} />
        ) : !s ? (
          <ActivityIndicator color={colors.textMuted} />
        ) : !s.watches ? (
          <Stale stale={q.isPlaceholderData}>
            <EmptyPage
              heading={tv ? 'No episodes logged yet' : 'No movies logged yet'}
              text={`Your hours, ratings and favourites show here once you log ${tv ? 'an episode' : 'a movie'}.`}
              art={shownKind}
              action={{ title: tv ? 'Find a show' : 'Find a movie', onPress: findTitle }}
            />
          </Stale>
        ) : (
          <Stale stale={q.isPlaceholderData}>
            {read ? (
              <>
                <View accessible accessibilityLabel={`${weekName(shown)}: ${plainTime(read.minutes ?? 0)}, ${count}`}>
                  <Text variant="caption" style={[styles.kicker, { color: colors.accentYours }]}>
                    {weekName(shown)}
                  </Text>
                  <Roll key={taps} text={plainTime(read.minutes ?? 0)} by={ROLL_NUMBER} variant="display" num style={styles.headline} />
                  <Text variant="muted" num>
                    {count} · Tap a bar to read that week.
                  </Text>
                </View>
                <View style={styles.chart}>
                  <Card>
                    <BarChart
                      bars={weeks.map((w, i) => ({ label: shortDay(w.label ?? ''), name: weekName(i), value: w.minutes ?? 0 }))}
                      format={plainTime}
                      picked={shown}
                      onPick={(i) => {
                        setWeek(weeks[i].label);
                        setTaps((n) => n + 1);
                      }}
                    />
                  </Card>
                </View>
              </>
            ) : null}

            {s.top_titles?.length
              ? line(
                  'top',
                  tv ? 'Most-watched series' : 'Most-watched movies',
                  <RankList
                    rows={s.top_titles.map((t) => ({
                      key: `${t.tmdb_kind}-${t.tmdb_id}`,
                      title: t.title ?? '',
                      detail: tv ? `${t.watches} ${t.watches === 1 ? 'episode' : 'episodes'}` : t.watches && t.watches > 1 ? `${t.watches} times` : undefined,
                      value: hours(t.minutes ?? 0),
                      onPress: () => openTitle({ kind: tv ? 'tv' : 'movie', id: t.tmdb_id ?? '', title: t.title }),
                    }))}
                  />,
                )
              : null}
            {tv && s.minutes_left != null
              ? line(
                  'left',
                  'Time left to watch',
                  <>
                    <Duration minutes={s.minutes_left} />
                    <Text variant="caption">Aired episodes you haven&apos;t seen of the shows you&apos;re on</Text>
                    {s.catch_up_date ? (
                      <View>
                        <Text variant="title" style={{ color: colors.accentYours }}>
                          Caught up by {at(s.catch_up_date).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}
                        </Text>
                        <Text variant="caption">At your pace of the last 8 weeks ({shortDuration(s.pace_minutes_per_week ?? 0)} a week)</Text>
                      </View>
                    ) : null}
                  </>,
                )
              : null}
            {line(
              'ratings',
              'Ratings',
              <>
                {s.ratings?.rated ? (
                  <>
                    <Text>
                      Average <Text style={{ color: colors.accentYours }}>{starText(Math.round(s.ratings.average ?? 0))}</Text>
                      <Text variant="muted" num>
                        {' '}
                        ({((s.ratings.average ?? 0) / 2).toFixed(1)} of 5)
                      </Text>
                    </Text>
                    <RatingsChart
                      buckets={Object.entries(s.ratings.distribution ?? {}).map(([r, n]) => ({ rating: Number(r), watches: n }))}
                      rated={s.ratings.rated}
                      average={s.ratings.average}
                    />
                  </>
                ) : (
                  <Text variant="muted">No ratings yet</Text>
                )}
              </>,
            )}
            {s.genres?.length ? line('genres', 'Genres', <BarList rows={s.genres.map((g) => ({ label: g.label ?? '', value: g.count ?? 0 }))} />) : null}
            {s.actors?.length || s.directors?.length
              ? line(
                  'people',
                  s.directors?.length ? (s.actors?.length ? 'Actors and directors' : 'Directors') : 'Actors',
                  <>
                    {s.actors?.length ? (
                      <PeopleList
                        people={s.actors}
                        unit={(n) => `${n.toLocaleString()} ${tv ? (n === 1 ? 'episode' : 'episodes') : n === 1 ? 'viewing' : 'viewings'}`}
                      />
                    ) : null}
                    {s.directors?.length ? (
                      <>
                        {s.actors?.length ? <Text variant="heading">Directors</Text> : null}
                        <PeopleList people={s.directors} unit={(n) => `${n.toLocaleString()} ${n === 1 ? 'viewing' : 'viewings'}`} />
                      </>
                    ) : null}
                  </>,
                )
              : null}
            {line(
              'all',
              'All time',
              <>
                <Duration minutes={s.minutes ?? 0} />
                <Fact label={tv ? 'Episodes watched' : 'Movies watched'} value={(tv ? s.episodes : s.movies) ?? 0} />
                <Fact label={tv ? 'Episodes rewatched' : 'Rewatches'} value={s.rewatches ?? 0} />
                <Fact label={tv ? 'Different shows' : 'Different movies'} value={(tv ? s.shows : s.films) ?? 0} />
                <Fact label="Current streak" value={s.streak?.current ?? 0} note={s.streak?.current === 1 ? 'day' : 'days'} />
                <Fact label="Longest streak" value={s.streak?.longest ?? 0} note={s.streak?.longest === 1 ? 'day' : 'days'} />
              </>,
            )}
            {line(
              'trend',
              'Months and years',
              <>
                {measures}
                <MiniSegment
                  options={[
                    ['months', 'Months'],
                    ['years', 'Years'],
                  ]}
                  value={period}
                  onChange={setPeriod}
                />
                <BarChart
                  resetKey={`${shownKind}-${measure}-${period}`}
                  bars={(s.trend?.[period] ?? []).map((p) => ({ label: period === 'months' ? shortMonth(p.label ?? '') : (p.label ?? ''), value: valueOf(p) }))}
                  format={fmt}
                />
              </>,
            )}
            {line(
              'weekday',
              'Day of the week',
              <>
                {measures}
                <BarChart
                  resetKey={`${shownKind}-${measure}`}
                  bars={(s.by_weekday ?? []).map((d) => ({ label: (d.label ?? '').slice(0, 3), value: valueOf(d) }))}
                  format={fmt}
                  height={110}
                />
              </>,
            )}
            {tv && s.shows_by_stage?.length
              ? line('stage', 'Breakdown by status', <BarList rows={s.shows_by_stage.map((x) => ({ label: x.label ?? '', value: x.count ?? 0 }))} />)
              : null}
            {tv && s.upcoming_by_month?.some((m) => m.watches)
              ? line(
                  'upcoming',
                  'Upcoming watch time',
                  s.upcoming_by_month.some((m) => m.minutes) ? (
                    <BarChart
                      bars={s.upcoming_by_month.map((m) => ({ label: shortMonth(m.label ?? ''), value: m.minutes ?? 0 }))}
                      format={(n) => hours(n)}
                      height={110}
                    />
                  ) : (
                    // Runtimes of unaired episodes are often unknown yet: count them instead.
                    <BarChart
                      bars={s.upcoming_by_month.map((m) => ({ label: shortMonth(m.label ?? ''), value: m.watches ?? 0 }))}
                      format={(n) => `${n} ${n === 1 ? 'episode' : 'episodes'}`}
                      height={110}
                    />
                  ),
                )
              : null}
            {tv && s.binges?.length
              ? line(
                  'binges',
                  'Biggest binges',
                  <RankList
                    rows={s.binges.map((b) => ({
                      key: `${b.tmdb_id}-${b.day}`,
                      title: b.title ?? '',
                      detail: `${at(b.day ?? '').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} · ${hours(b.minutes ?? 0)}`,
                      value: `${b.episodes} ep.`,
                      onPress: () => openTitle({ kind: 'tv', id: b.tmdb_id ?? '', title: b.title }),
                    }))}
                  />,
                )
              : null}
          </Stale>
        )}
      </ScrollView>
    </View>
  );
}

function Fact({ label, value, note }: { label: string; value: number; note?: string }) {
  return (
    <View style={styles.fact} accessible accessibilityLabel={`${label}: ${value.toLocaleString()}${note ? ` ${note}` : ''}`}>
      <Text style={{ flex: 1 }}>{label}</Text>
      <Text variant="heading" num>
        {value.toLocaleString()}
        {note ? <Text variant="muted">{` ${note}`}</Text> : null}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  segments: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth },
  segment: { flex: 1, alignItems: 'center', paddingVertical: 10, borderBottomWidth: 2, marginBottom: -StyleSheet.hairlineWidth },
  kicker: { textTransform: 'uppercase', letterSpacing: 0.6 },
  headline: { fontSize: 44, lineHeight: 52 },
  chart: { marginTop: 14, marginBottom: 8 },
  fact: { flexDirection: 'row', alignItems: 'baseline', gap: 12 },
});
