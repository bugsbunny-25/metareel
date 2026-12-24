import { Image } from 'expo-image';
import { router } from 'expo-router';
import { type PropsWithChildren, type ReactNode, useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { ArtworkFade } from '@/components/ArtworkFade';
import { Button } from '@/components/Button';
import { DrawnBookmark } from '@/components/Drawn';
import { Icon } from '@/components/Icon';
import { RollSwap } from '@/components/Roll';
import { SaveLine } from '@/components/SaveLine';
import { Panel } from '@/components/Screen';
import { Skeleton, SkeletonGroup } from '@/components/Skeleton';
import { Stale } from '@/components/Stale';
import { Text } from '@/components/Text';
import { type Breakout, breakouts, byDay, climbers, comingUp, elsewhereTitles, type Found, gemTitles, type KindFilter, namesOf, newTitles, ofKind } from '@/data/discover';
import { useBreakouts, useComing, useCountryCharts, useCountryNames, useDiscoverFrom, useElsewhere, useGems, useLongest, useNewOnMyServices, usePeopleOnCharts, useWhereYouWatch } from '@/data/discover-queries';
import { useTitleStates } from '@/data/use-title-state';
import { openTitle, setWatchlist } from '@/lib/actions';
import { announce } from '@/lib/announce';
import { shortDay, shortDayOf, tmdbImage, tmdbKind } from '@/lib/format';
import { selectionHaptic } from '@/lib/haptics';
import { useToday } from '@/lib/today';
import { titleWrite, useOutbox } from '@/offline';
import { onArtwork, pictureColors, useTheme } from '@/theme';

import { ClimberRow, type DiscoverPageName, discoverHref, FoundTile, PersonTile, RetryLine, SectionHead } from './discover-parts';

const TILE = 112;
const PER_RAIL = 20;
const CLIMBERS = 3;
const DAYS_SHOWN = 3;
/** How many days ahead Coming up looks on this page. */
const COMING_DAYS = 14;

/**
 * Discover (docs/design/app-spec.html): what the search tab shows before anything is typed, starting
 * with what you can watch today. The first two sections load at once, the others as you near them
 * (`reach`: how far down the page has been, plus a screen). The order never changes. One with
 * nothing in it isn't there; one that couldn't load is one line.
 */
export function DiscoverRails({ kind, reach }: { kind: KindFilter; reach: number }) {
  const sections = [Rising, NewHere, ComingSoon, Climbing, Gems, Elsewhere, Longest, Faces];
  return (
    <View>
      <From />
      {sections.map((Section, i) => (
        <Lazy key={i} eager={i < 2} reach={reach}>
          <Section kind={kind} />
        </Lazy>
      ))}
      <LookFurther />
    </View>
  );
}

/** Offline the page is what it last loaded: says from when. */
function From() {
  const at = useDiscoverFrom();
  const today = shortDay(useToday());
  if (!at) return null;
  const day = shortDayOf(at);
  return (
    <Text variant="muted" style={{ paddingBottom: 14 }}>
      Offline. This is from {day === today ? 'earlier today' : day}.
    </Text>
  );
}

/** Its children once the page has come near, and from then on. */
function Lazy({ eager, reach, children }: PropsWithChildren<{ eager: boolean; reach: number }>) {
  const [top, setTop] = useState<number | null>(null);
  const [near, setNear] = useState(eager);
  if (!near && top != null && top < reach) setNear(true);
  return (
    <View onLayout={near ? undefined : (e) => setTop(e.nativeEvent.layout.y)} style={near ? undefined : styles.ahead}>
      {near ? children : null}
    </View>
  );
}

type Props = { kind: KindFilter };
type State = { pending: boolean; failed: boolean; empty: boolean };

/** One section: grey while it loads, nothing when it's empty, one line when it failed. */
function Section({ title, hint, all, state, skeleton, onRetry, children }: PropsWithChildren<{ title: string; hint?: string; all?: ReturnType<typeof discoverHref>; state: State; skeleton: ReactNode; onRetry: () => unknown }>) {
  if (!state.pending && !state.failed && state.empty) return null;
  return (
    <View style={styles.section}>
      {state.failed ? (
        <RetryLine what={title} onRetry={onRetry} />
      ) : (
        <>
          <SectionHead title={title} hint={hint} all={state.pending ? undefined : all} />
          {state.pending ? <SkeletonGroup>{skeleton}</SkeletonGroup> : children}
        </>
      )}
    </View>
  );
}

const failed = (q: { data?: unknown; isError: boolean; fetchStatus?: string }) => !q.data && (q.isError || q.fetchStatus === 'paused');
const pageParams = (kind: KindFilter): Record<string, string> => (kind === 'all' ? {} : { kind });
const allOf = (page: DiscoverPageName, kind: KindFilter) => discoverHref(page, pageParams(kind));

const ROW = { flexDirection: 'row', gap: 12, overflow: 'hidden' } as const;
const railSkeleton = (
  <View style={ROW}>
    {[0, 1, 2, 3].map((i) => (
      <Skeleton key={i} width={TILE} height={TILE * 1.5} radius={10} />
    ))}
  </View>
);
const rowsSkeleton = <Skeleton width="100%" height={210} radius={16} />;

function Rail({ items, place }: { items: Found[]; place: string }) {
  return (
    <FlatList
      horizontal
      data={items.slice(0, PER_RAIL)}
      keyExtractor={(t) => t.key}
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      initialNumToRender={4}
      contentContainerStyle={{ gap: 12 }}
      renderItem={({ item }) => <FoundTile item={item} width={TILE} place={place} />}
    />
  );
}

/** The big card: a title breaking out in several countries, and why it is here. */
function Rising({ kind }: Props) {
  const q = useBreakouts();
  const names = useCountryNames();
  const stateOf = useTitleStates();
  const [at, setAt] = useState(0);
  const list = ofKind(breakouts((q.data?.items ?? []).filter((b) => kind === 'all' || tmdbKind(b.kind) === kind).filter((b) => !stateOf(tmdbKind(b.kind), b.tmdb_id ?? '').watched), names), kind);
  if (failed(q)) {
    return (
      <View style={styles.section}>
        <RetryLine what="what's breaking out" onRetry={q.refetch} />
      </View>
    );
  }
  if (q.isPending) {
    return (
      <SkeletonGroup style={styles.section}>
        <Skeleton width="100%" height={HERO} radius={18} />
      </SkeletonGroup>
    );
  }
  const item = list[at % Math.max(1, list.length)];
  if (!item) return null;
  const next = list.length > 1 ? list[(at + 1) % list.length] : undefined;
  return <RisingCard item={item} next={next} onNext={() => setAt((at + 1) % list.length)} />;
}

const HERO = 214;
/** The card's words are light on dark in both looks: they stand on a picture. */
const SCRIM = pictureColors.bgCanvas;

function RisingCard({ item, next, onNext }: { item: Breakout; next?: Breakout; onNext: () => void }) {
  const { colors, radius } = useTheme();
  const { fontScale } = useWindowDimensions();
  const on = useTitleStates()(item.kind, item.id).onWatchlist;
  const write = titleWrite(useOutbox(), 'watchlist', item.kind, item.id);
  // It never gets shorter, so what is below stays put as titles change.
  const [height, setHeight] = useState(HERO);
  const art = tmdbImage(item.backdrop ?? item.poster, 'w780');
  const ahead = tmdbImage(next?.backdrop ?? next?.poster, 'w780');
  useEffect(() => {
    if (ahead) void Image.prefetch(ahead);
  }, [ahead]);
  return (
    <View style={styles.section}>
      <View
        onLayout={(e) => {
          const h = Math.ceil(e.nativeEvent.layout.height);
          if (h > height) setHeight(h);
        }}
        style={[styles.card, { minHeight: height, borderRadius: radius.hero, backgroundColor: colors.bgSurface }]}
      >
        <View style={[StyleSheet.absoluteFill, styles.art, { borderRadius: radius.hero }]}>
          <Image source={art ? { uri: art } : null} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="top" transition={250} accessible={false} />
          <ArtworkFade color={SCRIM} stops={fontScale > 1.3 ? TALL_FADE : FADE} />
        </View>
        <Pressable accessibilityRole="button" onPress={() => openTitle(item)} style={({ pressed }) => [styles.words, { opacity: pressed ? 0.75 : 1 }]}>
          <RollSwap id={item.key} item={item}>
            {(b) => (
              <View style={{ gap: 2 }}>
                <Text variant="caption" style={styles.why}>
                  Breaking out
                </Text>
                <Text variant="title" numberOfLines={2} style={{ color: onArtwork }}>
                  {b.title}
                </Text>
                <Text variant="muted" style={{ color: ON_ART_MUTED }}>
                  {b.reason}
                </Text>
              </View>
            )}
          </RollSwap>
        </Pressable>
        <View style={styles.actions}>
          <Button
            kind={on ? 'quiet' : 'primary'}
            title={on ? 'On watchlist' : 'Watchlist'}
            icon={<DrawnBookmark on={on} size={18} color={on ? colors.textPrimary : colors.accentOn} onColor={colors.accentYours} />}
            saving={write?.status === 'pending'}
            back={write?.status === 'failed'}
            accessibilityLabel={on ? `Remove ${item.title} from your watchlist` : `Add ${item.title} to your watchlist`}
            onPress={() => {
              selectionHaptic();
              setWatchlist(item, !on);
            }}
          />
          {next ? (
            <Button
              kind="quiet"
              title="Next one"
              onPress={() => {
                onNext();
                announce(`${next.title}. ${next.reason}`);
              }}
            />
          ) : null}
        </View>
        <SaveLine item={write} />
      </View>
    </View>
  );
}

const FADE = [
  [0, 0.05],
  [0.3, 0.35],
  [0.6, 0.78],
  [1, 0.95],
] as const;
const TALL_FADE = [
  [0, 0.45],
  [0.3, 0.75],
  [1, 0.95],
] as const;
const ON_ART_MUTED = 'rgba(245,245,247,0.86)';

function NewHere({ kind }: Props) {
  const { country, services, chosen, ready, rotation } = useWhereYouWatch();
  const q = useNewOnMyServices(country, services, ready);
  const today = useToday();
  const stateOf = useTitleStates();
  const items = ofKind(newTitles(q.data ?? [], today), kind).filter((t) => !stateOf(t.kind, t.id).watched);
  const lost = failed(rotation);
  return (
    <Section
      title={chosen || !services.length ? 'New on your services' : `New on ${services[0].name}`}
      hint={chosen ? `${namesOf(services)}, last 7 days` : 'Last 7 days'}
      all={allOf('new', kind)}
      state={{ pending: !lost && (!ready || q.isPending) && !(q.paused && !q.data), failed: lost || (!q.data && (q.isError || q.paused)), empty: !items.length }}
      skeleton={railSkeleton}
      onRetry={() => (lost ? rotation.refetch() : q.refetch())}
    >
      <Rail items={items} place="new" />
      {ready && !chosen ? <Choose /> : null}
    </Section>
  );
}

/** Where to say which services you pay for, while none are. */
function Choose() {
  const { colors } = useTheme();
  return (
    <Pressable onPress={() => router.push('/settings')} accessibilityRole="link" hitSlop={8} style={styles.choose}>
      <Text variant="label" style={{ color: colors.accentYours }}>
        Choose your services
      </Text>
      <Icon name="chevron" size={16} color={colors.accentYours} />
    </Pressable>
  );
}

function ComingSoon({ kind }: Props) {
  const { colors } = useTheme();
  const today = useToday();
  const { country, services, families, ready } = useWhereYouWatch();
  const q = useComing(country, services, today, COMING_DAYS, ready);
  const stateOf = useTitleStates();
  const list = ofKind(comingUp({ calendar: q.calendar, upcoming: q.upcoming, families, only: new Set(services.map((s) => s.name)) }, today), kind);
  const days = byDay(list, (c) => stateOf(c.kind, c.id).onWatchlist || stateOf(c.kind, c.id).started).slice(0, DAYS_SHOWN);
  const lost = q.isError || (q.isPending && q.paused);
  return (
    <Section title="Coming up" hint={services.length ? `On ${namesOf(services)}` : undefined} all={allOf('coming', kind)} state={{ pending: !lost && (!ready || q.isPending), failed: lost, empty: !days.length }} skeleton={rowsSkeleton} onRetry={q.refetch}>
      <Panel>
        {days.map(({ date, items }) => {
          const [c] = items;
          const day = new Date(`${date}T12:00:00`);
          const sub = [c.what, c.service, items.length > 1 ? `and ${items.length - 1} more` : ''].filter(Boolean).join(' · ');
          return (
            <Pressable
              key={date}
              onPress={() => (items.length > 1 ? router.push(discoverHref('coming', { ...pageParams(kind), day: date })) : openTitle(c))}
              accessibilityRole="button"
              accessibilityLabel={`${date === today ? 'Today' : `${day.toLocaleDateString(undefined, { weekday: 'long' })} ${shortDay(date)}`}: ${c.title}, ${sub}`}
              style={({ pressed }) => [styles.day, { opacity: pressed ? 0.7 : 1 }]}
            >
              <View style={styles.date}>
                <Text variant="title" num>
                  {day.getDate()}
                </Text>
                <Text variant="caption">{date === today ? 'Today' : day.toLocaleDateString(undefined, { weekday: 'short' })}</Text>
              </View>
              <View style={{ flex: 1, gap: 1 }}>
                <Text variant="label" numberOfLines={2}>
                  {c.title}
                </Text>
                <Text variant="muted" numberOfLines={2}>
                  {sub}
                </Text>
              </View>
              <Icon name="chevron" size={16} color={colors.textMuted} />
            </Pressable>
          );
        })}
      </Panel>
    </Section>
  );
}

function Climbing({ kind }: Props) {
  const { here, country } = useWhereYouWatch();
  const q = useCountryCharts(country);
  const items = ofKind(climbers(q.data ?? {}), kind).slice(0, CLIMBERS);
  return (
    <Section title="Climbing now" hint={`Every chart in ${here}, since yesterday`} all={allOf('climbing', kind)} state={{ pending: q.isPending && !failed(q), failed: failed(q), empty: !items.length }} skeleton={rowsSkeleton} onRetry={q.refetch}>
      <Panel>
        {items.map((c) => (
          <ClimberRow key={c.key} item={c} place="climbing" />
        ))}
      </Panel>
    </Section>
  );
}

function Gems({ kind }: Props) {
  const { here, country, services, chosen, families } = useWhereYouWatch();
  const q = useGems(country);
  const stateOf = useTitleStates();
  const mine = new Set(services.map((s) => s.name));
  const items = ofKind(gemTitles(q.data?.items ?? [], families), kind).filter((t) => !stateOf(t.kind, t.id).watched && (!chosen || t.services?.some((s) => mine.has(s))));
  return (
    <Section
      title="Hidden gems"
      hint={`Rated 7.5 or more, off the charts, ${chosen ? 'on your services' : `streaming in ${here}`}`}
      all={allOf('gems', kind)}
      state={{ pending: q.isPending && !failed(q), failed: failed(q), empty: !items.length }}
      skeleton={railSkeleton}
      onRetry={q.refetch}
    >
      <Rail items={items} place="gems" />
    </Section>
  );
}

function Elsewhere({ kind }: Props) {
  const { country } = useWhereYouWatch();
  const names = useCountryNames();
  const q = useElsewhere(country);
  const stateOf = useTitleStates();
  const items = ofKind(elsewhereTitles(q.data?.items ?? [], names), kind).filter((t) => !stateOf(t.kind, t.id).watched);
  return (
    <Section title="Big elsewhere, not here yet" hint="In other countries’ Top 10" all={allOf('elsewhere', kind)} state={{ pending: q.isPending && !failed(q), failed: failed(q), empty: !items.length }} skeleton={railSkeleton} onRetry={q.refetch}>
      <Rail items={items} place="elsewhere" />
    </Section>
  );
}

function Longest({ kind }: Props) {
  const { here, country } = useWhereYouWatch();
  const q = useLongest(country, { kind, span: 'year', today: useToday(), limit: 20 });
  const items = (q.data?.items ?? []).flatMap((i): Found[] =>
    i.tmdb_id ? [{ key: `${i.kind}-${i.tmdb_id}`, kind: tmdbKind(i.kind), id: i.tmdb_id, title: i.name ?? '', poster: i.poster_path, line: `${i.days_at_number_1} ${i.days_at_number_1 === 1 ? 'day' : 'days'}` }] : [],
  );
  return (
    <Section title="Longest at #1" hint={`Days at the top in ${here}, this year`} all={allOf('longest', kind)} state={{ pending: q.isPending && !failed(q), failed: failed(q), empty: !items.length }} skeleton={railSkeleton} onRetry={q.refetch}>
      <Stale stale={q.isPlaceholderData}>
        <Rail items={items} place="longest" />
      </Stale>
    </Section>
  );
}

function Faces({ kind }: Props) {
  const { country } = useWhereYouWatch();
  const q = usePeopleOnCharts(country, { kind, limit: 20 });
  const people = q.data?.people ?? [];
  return (
    <Section
      title="Faces on the charts"
      hint="Whose films and shows chart most, last 90 days"
      all={allOf('people', kind)}
      state={{ pending: q.isPending && !failed(q), failed: failed(q), empty: !people.length }}
      skeleton={
        <View style={ROW}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} width={84} height={84} radius={42} />
          ))}
        </View>
      }
      onRetry={q.refetch}
    >
      <Stale stale={q.isPlaceholderData}>
        <FlatList
          horizontal
          data={people}
          keyExtractor={(p) => String(p.person_id)}
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ gap: 10 }}
          renderItem={({ item }) => <PersonTile person={item} width={92} />}
        />
      </Stale>
    </Section>
  );
}

const FURTHER: { title: string; hint: string; page: DiscoverPageName; params?: Record<string, string> }[] = [
  { title: 'New and upcoming', hint: 'Every service, by day', page: 'coming', params: { every: '1' } },
  { title: 'Netflix Top 10 worldwide', hint: 'Weekly views, by country', page: 'netflix' },
  { title: 'Leaderboards', hint: 'Most days at #1', page: 'longest' },
  { title: 'People', hint: 'Who is on the charts', page: 'people' },
];

function LookFurther() {
  const { colors } = useTheme();
  return (
    <View style={styles.section}>
      <SectionHead title="Look further" />
      <Panel>
        {FURTHER.map((f) => (
          <Pressable key={f.title} onPress={() => router.push(discoverHref(f.page, f.params))} accessibilityRole="link" style={({ pressed }) => [styles.link, { opacity: pressed ? 0.7 : 1 }]}>
            <View style={{ flex: 1, gap: 1 }}>
              <Text variant="label">{f.title}</Text>
              <Text variant="muted">{f.hint}</Text>
            </View>
            <Icon name="chevron" size={16} color={colors.textMuted} />
          </Pressable>
        ))}
      </Panel>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 10, paddingBottom: 26 },
  // About a section's height, so the ones after it aren't near yet.
  ahead: { height: 260 },
  card: { justifyContent: 'flex-end', padding: 16, gap: 12, borderCurve: 'continuous' },
  art: { overflow: 'hidden', borderCurve: 'continuous' },
  words: { flexGrow: 1, justifyContent: 'flex-end' },
  why: { color: pictureColors.deltaUp, textTransform: 'uppercase', letterSpacing: 0.6 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choose: { flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 44, alignSelf: 'flex-start' },
  day: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 52 },
  date: { width: 44, alignItems: 'center' },
  link: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
});
