import { type ReactElement, type ReactNode, useRef, useState } from 'react';
import { FlatList, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Chip } from '@/components/Chip';
import { EmptyPage } from '@/components/EmptyPage';
import { LoadError } from '@/components/LoadError';
import { Panel } from '@/components/Screen';
import { Skeleton, SkeletonGroup } from '@/components/Skeleton';
import { Stale } from '@/components/Stale';
import { Text } from '@/components/Text';
import { daysUntil } from '@/data/collections';
import { byDay, climbers, comingUp, elsewhereTitles, type Found, gemTitles, type KindFilter, newTitles, ofKind } from '@/data/discover';
import { type Role, type Span, useComing, useCountryCharts, useCountryNames, useElsewhere, useGems, useLongest, useNetflixWeek, useNewOnMyServices, usePeopleOnCharts, useWhereYouWatch } from '@/data/discover-queries';
import { providerName } from '@/data/scope';
import { useTitleStates } from '@/data/use-title-state';
import { posterGrid } from '@/layout/grid';
import { useTabBarSpace } from '@/layout/tab-bar-space';
import { useWindowClass } from '@/layout/window-class';
import { chunk } from '@/lib/chunk';
import { shortDay, tmdbKind } from '@/lib/format';
import { useToday } from '@/lib/today';
import { useTheme } from '@/theme';

import { ClimberRow, ComingRow, type DiscoverPageName, FoundTile, PersonTile, RankRow, RowBookmark } from './discover-parts';

// Discover's full pages (docs/design/app-spec.html). Three layouts and the faces of People; the
// filters are chips at the top. The filters that the server doesn't take run on what is loaded.

type PageProps = { initialKind: KindFilter; day?: string; everyService?: boolean };

export function DiscoverPage({ page, ...props }: PageProps & { page: DiscoverPageName }) {
  const Page = { new: NewPage, gems: GemsPage, elsewhere: ElsewherePage, coming: ComingPage, climbing: ClimbingPage, longest: LongestPage, netflix: NetflixPage, people: PeoplePage }[page];
  return Page ? <Page {...props} /> : <EmptyPage heading="Nothing here" text="Discover has no page by this name." />;
}

const GAP = 12;
type Query = { pending: boolean; failed: boolean; stale?: boolean; retry: () => unknown };
const query = (q: { data?: unknown; isPending: boolean; isError: boolean; fetchStatus?: string; isPlaceholderData?: boolean; refetch: () => unknown }): Query => {
  const failed = !q.data && (q.isError || q.fetchStatus === 'paused');
  return { failed, pending: q.isPending && !failed, stale: q.isPlaceholderData, retry: q.refetch };
};

/** A page: its name and filters scroll with the rows. */
function Page<T>({
  title,
  hint,
  chips,
  query: q,
  rows,
  rowKey,
  render,
  empty,
  onClear,
  start,
}: {
  title: string;
  hint?: string;
  chips?: ReactNode;
  query: Query;
  rows: T[];
  rowKey: (row: T, i: number) => string;
  render: (row: T) => ReactElement;
  empty: string;
  /** Takes the filters off, when they are what left nothing. */
  onClear?: () => void;
  /** The row to open on. */
  start?: number;
}) {
  const { colors, gutter } = useTheme();
  const barSpace = useTabBarSpace();
  const pad = useWindowClass() === 'compact' ? gutter.compact : 24;
  const list = useRef<FlatList<T>>(null);
  const [placed, setPlaced] = useState(!start || start < 0);
  return (
    <FlatList
      ref={list}
      data={q.failed || q.pending ? [] : rows}
      keyExtractor={rowKey}
      style={{ backgroundColor: colors.bgCanvas }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingHorizontal: pad, paddingBottom: 32 + barSpace, gap: 16 }}
      onContentSizeChange={() => {
        if (placed || !start || !rows[start]) return;
        setPlaced(true);
        list.current?.scrollToIndex({ index: start, animated: false, viewOffset: 8 });
      }}
      // Not measured yet: close to it first, then to it.
      onScrollToIndexFailed={({ index, averageItemLength }) => {
        list.current?.scrollToOffset({ offset: index * averageItemLength, animated: false });
        setTimeout(() => list.current?.scrollToIndex({ index, animated: false, viewOffset: 8 }), 80);
      }}
      ListHeaderComponent={
        <View style={styles.header}>
          <Text variant="display" accessibilityRole="header">
            {title}
          </Text>
          {hint ? <Text variant="muted">{hint}</Text> : null}
          {chips ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -pad }} contentContainerStyle={[styles.chips, { paddingHorizontal: pad }]}>
              {chips}
            </ScrollView>
          ) : null}
          {q.failed ? <LoadError message={`Couldn't load this page. It needs a connection.`} onRetry={q.retry} /> : null}
          {q.pending ? (
            <SkeletonGroup style={{ gap: 14 }}>
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} width="100%" height={96} radius={14} />
              ))}
            </SkeletonGroup>
          ) : null}
          {!q.failed && !q.pending && !rows.length ? (
            onClear ? <EmptyPage heading="Nothing matches" text="No titles pass these filters." action={{ title: 'Clear filters', onPress: onClear }} /> : <EmptyPage heading="Nothing here yet" text={empty} />
          ) : null}
        </View>
      }
      renderItem={({ item }) => <Stale stale={!!q.stale}>{render(item)}</Stale>}
    />
  );
}

/** Titles as posters, as many to a row as fit. */
function usePosterRows(items: Found[]) {
  const { width } = useWindowDimensions();
  const { gutter } = useTheme();
  const wc = useWindowClass();
  const pad = wc === 'compact' ? gutter.compact : 24;
  const [box, setBox] = useState(0);
  const { cols, tileWidth } = posterGrid(box || width, box ? 0 : pad, box ? 0 : pad, GAP);
  return { rows: chunk(items, cols), tileWidth, onBox: (w: number) => w > 0 && Math.round(w) !== box && setBox(Math.round(w)) };
}

function PosterPage({ title, hint, chips, query: q, items, empty, onClear, place }: { title: string; hint?: string; chips?: ReactNode; query: Query; items: Found[]; empty: string; onClear?: () => void; place: string }) {
  const { rows, tileWidth, onBox } = usePosterRows(items);
  return (
    <Page
      title={title}
      hint={hint}
      chips={chips}
      query={q}
      rows={rows}
      rowKey={(r) => r[0].key}
      empty={empty}
      onClear={onClear}
      render={(row) => (
        <View style={styles.row} onLayout={(e) => onBox(e.nativeEvent.layout.width)}>
          {row.map((t) => (
            // A view each: the link's own menu would count as a second item and double the gap.
            <View key={t.key}>
              <FoundTile item={t} width={tileWidth} place={place} />
            </View>
          ))}
        </View>
      )}
    />
  );
}

/** Films and Shows, as two chips that switch each other off. */
function KindChips({ kind, onKind }: { kind: KindFilter; onKind: (k: KindFilter) => void }) {
  return (
    <>
      <Chip role="checkbox" label="Films" selected={kind === 'movie'} onPress={() => onKind(kind === 'movie' ? 'all' : 'movie')} />
      <Chip role="checkbox" label="Shows" selected={kind === 'tv'} onPress={() => onKind(kind === 'tv' ? 'all' : 'tv')} />
    </>
  );
}

function NewPage({ initialKind }: PageProps) {
  const [kind, setKind] = useState(initialKind);
  const [service, setService] = useState<string | null>(null);
  const today = useToday();
  const stateOf = useTitleStates();
  const { country, services, chosen, ready } = useWhereYouWatch();
  const q = useNewOnMyServices(country, services, ready);
  const items = ofKind(newTitles(q.data ?? [], today), kind).filter((t) => !stateOf(t.kind, t.id).watched && (!service || t.services?.includes(service)));
  const failed = !q.data && (q.isError || q.paused);
  return (
    <PosterPage
      title={chosen || !services.length ? 'New on your services' : `New on ${services[0].name}`}
      hint="Added in the last 7 days. What you've seen is left out."
      place="new-page"
      query={{ failed, pending: !failed && (!ready || q.isPending), retry: q.refetch }}
      items={items}
      empty="Nothing was added in the last week."
      onClear={kind !== 'all' || service ? () => (setKind('all'), setService(null)) : undefined}
      chips={
        <>
          <KindChips kind={kind} onKind={setKind} />
          {services.length > 1 ? services.map((s) => <Chip key={s.slug} role="checkbox" label={s.name} selected={service === s.name} onPress={() => setService(service === s.name ? null : s.name)} />) : null}
        </>
      }
    />
  );
}

const SINCE = 2010;
const GENRES = 6;
function GemsPage({ initialKind }: PageProps) {
  const { here, country, services, chosen, families } = useWhereYouWatch();
  const [kind, setKind] = useState(initialKind);
  const [picked, setMine] = useState<boolean | null>(null);
  const mine = picked ?? chosen;
  const [high, setHigh] = useState(false);
  const [recent, setRecent] = useState(false);
  const [genre, setGenre] = useState<string | null>(null);
  const stateOf = useTitleStates();
  const q = useGems(country);
  const names = new Set(services.map((s) => s.name));
  const base = ofKind(gemTitles(q.data?.items ?? [], families), kind).filter(
    (t) => !stateOf(t.kind, t.id).watched && (!mine || t.services?.some((s) => names.has(s))) && (!high || (t.imdb ?? 0) >= 8) && (!recent || (t.year ?? 0) >= SINCE),
  );
  const tally = new Map<string, number>();
  for (const t of base) for (const g of t.genres ?? []) tally.set(g, (tally.get(g) ?? 0) + 1);
  const genres = [...tally].sort((a, b) => b[1] - a[1]).slice(0, GENRES).map(([g]) => g);
  if (genre && !genres.includes(genre)) genres.unshift(genre);
  return (
    <PosterPage
      title="Hidden gems"
      hint={`Rated 7.5 or more on IMDb, streaming in ${here}, not in its Top 10 lately.`}
      place="gems-page"
      query={query(q)}
      items={base.filter((t) => !genre || t.genres?.includes(genre))}
      empty="The ratings and services they are picked from are still being collected."
      onClear={kind !== 'all' || mine || high || recent || genre ? () => (setKind('all'), setMine(false), setHigh(false), setRecent(false), setGenre(null)) : undefined}
      chips={
        <>
          {chosen ? <Chip role="checkbox" label="On my services" selected={mine} onPress={() => setMine(!mine)} /> : null}
          <KindChips kind={kind} onKind={setKind} />
          <Chip role="checkbox" label="8+" selected={high} onPress={() => setHigh(!high)} />
          <Chip role="checkbox" label={`Since ${SINCE}`} selected={recent} onPress={() => setRecent(!recent)} />
          {genres.map((g) => (
            <Chip key={g} role="checkbox" label={g} selected={genre === g} onPress={() => setGenre(genre === g ? null : g)} />
          ))}
        </>
      }
    />
  );
}

function ElsewherePage({ initialKind }: PageProps) {
  const { here, country } = useWhereYouWatch();
  const names = useCountryNames();
  const [kind, setKind] = useState(initialKind);
  const stateOf = useTitleStates();
  const q = useElsewhere(country);
  return (
    <PosterPage
      title="Big elsewhere, not here yet"
      hint={`In other countries' Top 10 this week, and not streaming in ${here}.`}
      place="elsewhere-page"
      query={query(q)}
      items={ofKind(elsewhereTitles(q.data?.items ?? [], names), kind).filter((t) => !stateOf(t.kind, t.id).watched)}
      empty="Everything charting elsewhere streams here too."
      onClear={kind === 'all' ? undefined : () => setKind('all')}
      chips={<KindChips kind={kind} onKind={setKind} />}
    />
  );
}

/** How many days the calendar covers here (the server gives at most 62). */
const COMING_DAYS = 60;
function dayTitle(date: string, today: string) {
  const days = daysUntil(date, today);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' });
}

function ComingPage({ initialKind, day, everyService }: PageProps) {
  const { here, country, services, all, families, ready } = useWhereYouWatch();
  const today = useToday();
  const [mine, setMine] = useState(!everyService);
  const [seasons, setSeasons] = useState(false);
  const [kind, setKind] = useState(initialKind);
  const on = mine ? services : all;
  const q = useComing(country, on, today, COMING_DAYS, ready);
  const stateOf = useTitleStates();
  const list = ofKind(comingUp({ calendar: q.calendar, upcoming: q.upcoming, families, only: mine ? new Set(services.map((s) => s.name)) : undefined }, today), kind).filter((c) => !seasons || c.season);
  const days = byDay(list, (c) => stateOf(c.kind, c.id).onWatchlist || stateOf(c.kind, c.id).started);
  const failed = q.isError || (q.isPending && q.paused);
  return (
    <Page
      title="Coming up"
      hint={mine ? undefined : `Every service in ${here}`}
      query={{ failed, pending: !failed && (!ready || q.isPending), retry: q.refetch }}
      rows={days}
      rowKey={(d) => d.date}
      start={day ? days.findIndex((d) => d.date === day) : undefined}
      empty="Nothing is announced yet."
      onClear={mine || seasons || kind !== 'all' ? () => (setMine(false), setSeasons(false), setKind('all')) : undefined}
      chips={
        <>
          <Chip role="checkbox" label="On my services" selected={mine} onPress={() => setMine(!mine)} />
          <Chip role="checkbox" label="New seasons" selected={seasons} onPress={() => (setSeasons(!seasons), setKind('all'))} />
          <Chip role="checkbox" label="Films" selected={kind === 'movie'} onPress={() => (setKind(kind === 'movie' ? 'all' : 'movie'), setSeasons(false))} />
          {kind === 'tv' ? <Chip role="checkbox" label="Shows" selected onPress={() => setKind('all')} /> : null}
        </>
      }
      render={(d) => (
        <View style={{ gap: 8 }}>
          <Text variant="heading" accessibilityRole="header">
            {dayTitle(d.date, today)}
          </Text>
          <Panel>
            {d.items.map((c) => (
              <ComingRow key={c.key} item={c} />
            ))}
          </Panel>
        </View>
      )}
    />
  );
}

function ClimbingPage({ initialKind }: PageProps) {
  const { here, country } = useWhereYouWatch();
  const [kind, setKind] = useState(initialKind);
  const [service, setService] = useState<string | null>(null);
  const q = useCountryCharts(country);
  const all = ofKind(climbers(q.data ?? {}), kind);
  const slugs = [...new Set(all.map((c) => c.provider))];
  const rows = all.filter((c) => !service || c.provider === service);
  return (
    <Page
      title="Climbing now"
      hint={`Up since yesterday, in every chart in ${here}.`}
      query={query(q)}
      rows={rows}
      rowKey={(c) => c.key}
      empty="Nothing went up since the last chart."
      onClear={kind !== 'all' || service ? () => (setKind('all'), setService(null)) : undefined}
      chips={
        <>
          <KindChips kind={kind} onKind={setKind} />
          {slugs.map((s) => (
            <Chip key={s} role="checkbox" label={providerName(s)} selected={service === s} onPress={() => setService(service === s ? null : s)} />
          ))}
        </>
      }
      render={(c) => <ClimberRow item={c} place="climbing-page" />}
    />
  );
}

function LongestPage({ initialKind }: PageProps) {
  const { here, country, all } = useWhereYouWatch();
  const today = useToday();
  const [span, setSpan] = useState<Span>('year');
  const [kind, setKind] = useState(initialKind);
  const [service, setService] = useState<string | null>(null);
  const q = useLongest(country, { kind, span, provider: service ?? undefined, today });
  return (
    <Page
      title="Longest at #1"
      hint={`Days at the top of a Top 10 in ${here}.`}
      query={query(q)}
      rows={q.data?.items ?? []}
      rowKey={(i) => `${i.kind}-${i.tmdb_id ?? i.slug}`}
      empty="No charts are stored for this time yet."
      onClear={kind !== 'all' || service ? () => (setKind('all'), setService(null)) : undefined}
      chips={
        <>
          <Chip role="radio" label="This year" selected={span === 'year'} onPress={() => setSpan('year')} />
          <Chip role="radio" label="12 months" selected={span === 'months'} onPress={() => setSpan('months')} />
          <KindChips kind={kind} onKind={setKind} />
          {all.map((s) => (
            <Chip key={s.slug} role="checkbox" label={s.name} selected={service === s.slug} onPress={() => setService(service === s.slug ? null : s.slug)} />
          ))}
        </>
      }
      render={(i) => {
        const t = { kind: tmdbKind(i.kind), id: i.tmdb_id ?? '', title: i.name ?? '', poster: i.poster_path };
        const days = i.days_at_number_1 ?? 0;
        return (
          <RankRow
            rank={i.position ?? 0}
            item={t}
            place="longest-page"
            line={[`${days} ${days === 1 ? 'day' : 'days'}`, (i.providers ?? []).map(providerName).join(', ')].filter(Boolean).join(' · ')}
            right={t.id ? <RowBookmark {...t} /> : null}
          />
        );
      }}
    />
  );
}

const viewsText = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n));

function NetflixPage({ initialKind }: PageProps) {
  const { here, country } = useWhereYouWatch();
  const [local, setLocal] = useState(false);
  const [kind, setKind] = useState(initialKind);
  const q = useNetflixWeek(local ? country : null);
  const items = (q.data?.items ?? []).filter((i) => kind === 'all' || (i.category?.startsWith('TV') ? 'tv' : 'movie') === kind);
  const groups = [...new Set(items.map((i) => i.category ?? ''))].map((category) => ({ category, items: items.filter((i) => i.category === category) }));
  return (
    <Page
      title="Netflix Top 10"
      hint={q.data?.week ? `Netflix's own list for the week to ${shortDay(q.data.week)}.` : "Netflix's own weekly list."}
      query={query(q)}
      rows={groups}
      rowKey={(g) => g.category}
      empty="Netflix hasn't published a week yet."
      onClear={kind === 'all' ? undefined : () => setKind('all')}
      chips={
        <>
          <Chip role="radio" label="Worldwide" selected={!local} onPress={() => setLocal(false)} />
          <Chip role="radio" label={here.replace(/^the /, '')} selected={local} onPress={() => setLocal(true)} />
          <KindChips kind={kind} onKind={setKind} />
        </>
      }
      render={(g) => (
        <View style={{ gap: 8 }}>
          <Text variant="heading" accessibilityRole="header">
            {g.category.replace(/^TV\b/, 'Shows')}
          </Text>
          <Panel>
            {g.items.map((i) => {
              const t = { kind: (i.tmdb_kind ?? tmdbKind(i.kind)) as 'movie' | 'tv', id: i.tmdb_id ?? '', title: i.show_title ?? '', poster: i.poster_path };
              const weeks = i.cumulative_weeks ?? 0;
              return (
                <RankRow
                  key={i.rank}
                  rank={i.rank ?? 0}
                  item={t}
                  place={`netflix-${g.category}`}
                  line={[i.season_number ? `Season ${i.season_number}` : '', i.views ? `${viewsText(i.views)} views` : '', weeks ? `${weeks} ${weeks === 1 ? 'week' : 'weeks'}` : ''].filter(Boolean).join(' · ')}
                  right={t.id ? <RowBookmark {...t} /> : null}
                />
              );
            })}
          </Panel>
        </View>
      )}
    />
  );
}

const ROLES: [Role, string][] = [
  ['actor', 'Actors'],
  ['director', 'Directors'],
  ['writer', 'Writers'],
];

function PeoplePage({ initialKind }: PageProps) {
  const { here, country } = useWhereYouWatch();
  const { width } = useWindowDimensions();
  const [role, setRole] = useState<Role>('actor');
  const [kind, setKind] = useState(initialKind);
  const q = usePeopleOnCharts(country, { kind, role });
  const cols = Math.max(3, Math.floor(width / 130));
  return (
    <Page
      title="Faces on the charts"
      hint={`Whose titles earned the most Top 10 points in ${here}, last 90 days.`}
      query={query(q)}
      rows={chunk(q.data?.people ?? [], cols)}
      rowKey={(r) => String(r[0].person_id)}
      empty="Credits for the charting titles are still being collected."
      onClear={kind === 'all' ? undefined : () => setKind('all')}
      chips={
        <>
          {ROLES.map(([r, label]) => (
            <Chip key={r} role="radio" label={label} selected={role === r} onPress={() => setRole(r)} />
          ))}
          <KindChips kind={kind} onKind={setKind} />
        </>
      }
      render={(row) => (
        <View style={styles.faces}>
          {row.map((p) => (
            <View key={p.person_id} style={{ width: `${100 / cols}%`, alignItems: 'center' }}>
              <PersonTile person={p} width={104} />
            </View>
          ))}
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  header: { gap: 12, paddingTop: 4 },
  chips: { gap: 8 },
  row: { flexDirection: 'row', gap: GAP },
  faces: { flexDirection: 'row' },
});
