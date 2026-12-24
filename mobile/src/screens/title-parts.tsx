import { Image } from 'expo-image';
import { useQueries } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, useWindowDimensions, View, type ViewStyle } from 'react-native';
import Animated, { FadeIn, type SharedValue, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import type { components } from '@/api/schema';
import { ArtworkBlur, useArtworkBlur } from '@/components/ArtworkBlur';
import { ArtworkFade } from '@/components/ArtworkFade';
import { CertificationBadge } from '@/components/CertificationBadge';
import { Poster } from '@/components/Poster';
import { Skeleton, SkeletonGroup } from '@/components/Skeleton';
import { RatingLogo } from '@/components/RatingLogo';
import { Top10Badge } from '@/components/Top10Badge';
import { Panel } from '@/components/Screen';
import { Stale } from '@/components/Stale';
import { Text } from '@/components/Text';
import { useStackedLine } from '@/components/UndoRow';
import { titleAvailabilityQuery, usePreferences, useRotation } from '@/data/queries';
import { providerName } from '@/data/scope';
import { familyMap, mergeServices, type Service } from '@/data/services';
import { useTop10Of } from '@/data/top10now';
import { useWindowClass } from '@/layout/window-class';
import { runtimeText, shortDay, tmdbImage } from '@/lib/format';
import { breaksAWord } from '@/lib/line-breaks';
import { duration, useReduceMotion } from '@/lib/motion';
import { useHeroSize } from '@/screens/hero-size';
import { MiniSegment } from '@/screens/stats-parts';
import { useTheme } from '@/theme';

// The sections a film's page and a show's page share: the hero, scores, where to watch, today's chart positions and the facts.

type Overview = components['schemas']['TitleOverview'];
type Metadata = components['schemas']['TmdbMetadata'];
type Provider = components['schemas']['WatchProvider'];

const NO_BLEED = { left: 0, right: 0 };

/**
 * The top of a film's or show's page. With artwork it runs edge to edge and
 * melts into the page, the poster over its lower edge with the name beside it
 * and the buttons under both. Without, all of it sits in a card tinted with
 * the poster's colour.
 */
export function Hero({
  art,
  bleed = NO_BLEED,
  above = 0,
  bar = 0,
  scroll,
  onShown,
  status,
  poster,
  title,
  tint,
  facts,
  lines = [],
  children,
  kind,
  tmdbId,
  logo,
  certification,
  sharedTag,
}: {
  /** The backdrop (TMDB path); null when there is none, undefined while that isn't known (its space is held). */
  art?: string | null;
  /** The page's padding at the sides and above, which the artwork covers. */
  bleed?: { left: number; right: number };
  above?: number;
  /** The part of `above` under the status bar and Back: the artwork is that much taller. */
  bar?: number;
  /** How far the page has scrolled, for the artwork to follow. */
  scroll?: SharedValue<number>;
  /** The artwork has loaded. */
  onShown?: () => void;
  /** Where you stand with it, beside the poster. */
  status?: ReactNode;
  poster?: string | null;
  title: string;
  /** The title's logo (TMDB path): shown for the name on dark themes. */
  logo?: string | null;
  /** The age rating in your country, as a badge at the start of the facts line. */
  certification?: string | null;
  tint?: string | null;
  /** The short facts beside the rating: year (or years) and length (or seasons). */
  facts: string;
  /** Lines under it, one each and in this order: a show's network, then genres. */
  lines?: string[];
  /** The buttons. */
  children?: ReactNode;
  /** The title, for the Top 10 badge and "No. 2 in films today" when it charts. */
  kind?: string;
  tmdbId?: string;
  /** The tag of the poster that opened the page, which moves here. */
  sharedTag?: string;
}) {
  const { colors, radius, scheme } = useTheme();
  const top = useTop10Of(kind, tmdbId);
  const wide = useWindowClass() !== 'compact';
  // TMDB's logos are mostly light artwork made for dark backdrops, so a light
  // theme keeps the typeset name.
  const logoUri = scheme === 'dark' ? tmdbImage(logo, 'w500') : null;
  // A tint that arrives after the hero is up fades in (duration.slow); one known on the first
  // frame (a cached title) is just there. A different colour remounts the layer, so the
  // colour itself is never animated (Android draws a recoloured rounded view square).
  // Layout animations follow the system's Reduce Motion setting.
  const [tintAtMount] = useState(tint);
  const size = useHeroSize();
  const largeText = useStackedLine();
  // The title is fitted afresh at another text size, so it grows back too.
  const { fontScale } = useWindowDimensions();
  const words = (
    <>
        {top ? (
          <View style={styles.top10} accessible accessibilityLabel={`Number ${top.rank} in ${top.category === 'tv_shows' ? 'shows' : 'films'} today on ${providerName(top.provider)}`}>
            <Top10Badge size={22} />
            <Text variant="label">No. {top.rank} in {top.category === 'tv_shows' ? 'shows' : 'films'} today</Text>
            <Text variant="muted">on {providerName(top.provider)}</Text>
          </View>
        ) : null}
        {logoUri ? (
          <View accessible accessibilityRole="header" accessibilityLabel={title} style={styles.logoBox}>
            <Image source={{ uri: logoUri }} style={StyleSheet.absoluteFill} contentFit="contain" contentPosition="left" transition={150} />
          </View>
        ) : (
          <HeroTitle key={`${fontScale} ${title}`} title={title} short={art !== null} />
        )}
        {/* In a fixed order, one line each, so long facts never wrap under the badge:
            rating + year and length, then (in the card; About has them too) network and genres.
            Enlarged text doesn't fit beside the poster, so there the facts wrap instead of being cut. */}
        {facts || certification ? (
          <View key={largeText ? 'wrapped' : 'line'} style={[styles.metaRow, largeText && styles.metaWrapped]}>
            {certification ? <CertificationBadge rating={certification} size={14} /> : null}
            {facts ? (
              <Text variant="muted" num numberOfLines={largeText ? undefined : 1} style={{ flexShrink: 1 }}>
                {facts}
              </Text>
            ) : null}
          </View>
        ) : null}
    </>
  );
  if (art !== null) {
    return (
      <View style={{ paddingTop: size.over + bar - above }}>
        <HeroArt path={art} tint={tint} over={size.over + bar} height={size.art + bar} bar={bar} scroll={scroll} onShown={onShown} style={{ top: -above, left: -bleed.left, right: -bleed.right }} />
        <View style={[styles.heroRow, wide && { gap: 24 }]}>
          <Poster path={poster} title={title} width={size.poster} sharedTag={sharedTag} />
          {/* Level with the poster's lower edge; a long name grows down from its top. */}
          <View style={[styles.heroText, { minHeight: size.poster * 1.5, justifyContent: 'flex-end' }]}>
            {words}
            {status}
          </View>
        </View>
        {children ? <View style={styles.heroActions}>{children}</View> : null}
      </View>
    );
  }
  return (
    <View style={[styles.hero, wide && styles.heroWide, { backgroundColor: colors.bgSurface, borderRadius: radius.hero, borderCurve: 'continuous' }]}>
      {tint ? (
        <Animated.View
          key={tint}
          testID="hero-tint"
          entering={tint === tintAtMount ? undefined : FadeIn.duration(duration.slow)}
          style={[StyleSheet.absoluteFill, { pointerEvents: 'none', borderRadius: radius.hero, borderCurve: 'continuous' }]}
        >
          <View style={[StyleSheet.absoluteFill, { backgroundColor: tint, opacity: 0.4, borderRadius: radius.hero, borderCurve: 'continuous' }]} />
        </Animated.View>
      ) : null}
      <Poster path={poster} title={title} width={size.card} sharedTag={sharedTag} />
      <View style={styles.heroText}>
        {words}
        {lines.filter(Boolean).map((l) => (
          <Text key={l} variant="muted" numberOfLines={1}>
            {l}
          </Text>
        ))}
        {status}
        {children}
      </View>
    </View>
  );
}

/** How much slower than the page the artwork moves. */
const PARALLAX = 0.35;

/** Dark behind the clock and Back, which are white over artwork. */
const TOP_SHADE = [
  [0, 0.5],
  [0.5, 0.28],
  [1, 0],
] as const;

/**
 * Clear at the top; all but solid from `at`, where the name can start (its poster's top edge).
 * Over artwork that goes out of focus it starts lower, and is as solid under the words.
 */
const artFade = (at: number, blurred: boolean) =>
  [
    [0, 0],
    [at * (blurred ? 0.55 : 0.4), 0],
    [at * (blurred ? 0.71 : 0.6), 0.2],
    [at * (blurred ? 0.85 : 0.78), 0.56],
    [at * 0.97, 0.88],
    [(1 + at) / 2, 0.97],
    [1, 1],
  ] as const;

/**
 * The artwork behind a page's top. Scrolling up, the picture moves slower than
 * the page, while the fade stays with the words it is there for. Pulled down
 * (iOS), it stretches from the top edge, so no gap opens above it; Android
 * stretches the whole page itself.
 */
function HeroArt({ path, tint, over, height, bar, scroll, onShown, style }: { path?: string; tint?: string | null; /** Where the poster starts. */ over: number; height: number; bar: number; scroll?: SharedValue<number>; onShown?: () => void; style: ViewStyle }) {
  const { colors } = useTheme();
  const reduced = useReduceMotion();
  const blurred = useArtworkBlur();
  const [loaded, setLoaded] = useState(false);
  const still = useSharedValue(0);
  const y = scroll ?? still;
  const stretch = useAnimatedStyle(() => {
    const pull = Math.max(0, -y.get());
    return { transform: [{ translateY: -pull }, { scale: 1 + pull / height }] };
  });
  const drift = useAnimatedStyle(() => ({ transform: [{ translateY: reduced ? 0 : Math.min(height, Math.max(0, y.get())) * PARALLAX }] }));
  return (
    <Animated.View testID="hero-art" style={[styles.art, { height }, style, stretch]}>
      {tint ? <View style={[StyleSheet.absoluteFill, { backgroundColor: tint, opacity: 0.4 }]} /> : null}
      <Animated.View style={[StyleSheet.absoluteFill, drift]}>
        <Image testID="hero-picture" source={path ? { uri: tmdbImage(path, 'w1280')! } : null} style={StyleSheet.absoluteFill} contentFit="cover" transition={duration.slow} accessible={false} onLoad={() => { setLoaded(true); onShown?.(); }} />
        {blurred && loaded && path ? <ArtworkBlur uri={tmdbImage(path, 'w780')!} at={over / height} /> : null}
      </Animated.View>
      {/* It comes with the picture: over the empty page it would only be a smudge. */}
      {bar && loaded ? (
        <Animated.View testID="hero-shade" entering={FadeIn.duration(duration.slow)} style={{ height: bar * 1.3 }}>
          <ArtworkFade color="#000000" stops={TOP_SHADE} />
        </Animated.View>
      ) : null}
      <ArtworkFade color={colors.bgCanvas} stops={artFade(over / height, blurred)} />
    </Animated.View>
  );
}

/** The largest and smallest size of a hero's typeset title. */
const TITLE_MAX = 30;
const TITLE_MIN = 18;

/**
 * A hero's typeset title. A narrow column would otherwise break a long word
 * mid-way ("Resurrectio" / "n"); while a laid-out line ends inside a word,
 * the size steps down (to TITLE_MIN at most) until every word fits on a line.
 * Over artwork (`short`) it also steps down to take three lines at most, so
 * the buttons under it stay on the first screen. With the phone's text enlarged,
 * a word that still doesn't fit goes on down until it does, never drawn smaller
 * than TITLE_MIN is at the normal text size. When its column changes (the phone
 * was turned) it's fitted again from the top.
 */
function HeroTitle({ title, short }: { title: string; short: boolean }) {
  const [size, setSize] = useState(TITLE_MAX);
  const { fontScale } = useWindowDimensions();
  const wordMin = Math.min(TITLE_MIN, Math.ceil(TITLE_MIN / fontScale));
  const column = useRef(0);
  return (
    <Text
      variant="display"
      accessibilityRole="header"
      style={size === TITLE_MAX ? undefined : { fontSize: size, lineHeight: Math.round(size * 1.2) }}
      onLayout={(e) => {
        const width = Math.round(e.nativeEvent.layout.width);
        if (column.current && column.current !== width) setSize(TITLE_MAX);
        column.current = width;
      }}
      onTextLayout={(e) => {
        const lines = e.nativeEvent.lines.map((l) => l.text);
        const min = breaksAWord(lines) ? wordMin : short && lines.length > 3 ? TITLE_MIN : TITLE_MAX;
        if (size > min) setSize((n) => Math.max(min, n - 2));
      }}
    >
      {title || ' '}
    </Text>
  );
}

/**
 * The scores, each opening its source: IMDb's and Rotten Tomatoes' title
 * pages (their apps take the link when installed) and TMDB's.
 */
export function Scores({ overview }: { overview?: Overview }) {
  const r = overview?.ratings;
  const m = overview?.metadata;
  if (!r || !(r.imdb || r.rotten_tomatoes || m?.vote_average)) return null;
  const imdbUrl = r.imdb?.url ?? (r.imdb_id ? `https://www.imdb.com/title/${r.imdb_id}/` : null);
  const rtUrl = r.rotten_tomatoes?.url ?? null;
  const tmdbUrl = overview?.kind && overview.tmdb_id ? `https://www.themoviedb.org/${overview.kind}/${overview.tmdb_id}` : null;
  return (
    <View style={styles.scores}>
      {r.imdb ? <Score label="IMDb" value={r.imdb.rating.toFixed(1)} logo={<RatingLogo source="imdb" />} url={imdbUrl} /> : null}
      {r.rotten_tomatoes?.critics_score != null ? (
        <Score
          label={r.rotten_tomatoes.certified_fresh ? 'Tomatometer, Certified Fresh' : 'Tomatometer'}
          value={`${r.rotten_tomatoes.critics_score}%`}
          logo={<RatingLogo source="rt" rotten={r.rotten_tomatoes.critics_score < 60} certified={!!r.rotten_tomatoes.certified_fresh} />}
          url={rtUrl}
        />
      ) : null}
      {r.rotten_tomatoes?.audience_score != null ? (
        <Score
          label="Popcornmeter"
          value={`${r.rotten_tomatoes.audience_score}%`}
          logo={<RatingLogo source="rt-audience" rotten={r.rotten_tomatoes.audience_score < 60} />}
          url={rtUrl}
        />
      ) : null}
      {m?.vote_average ? <Score label="TMDB" value={m.vote_average.toFixed(1)} logo={<RatingLogo source="tmdb" />} url={tmdbUrl} /> : null}
    </View>
  );
}

function Score({ label, value, logo, url }: { label: string; value: string; logo: ReactNode; url?: string | null }) {
  const { colors, radius } = useTheme();
  return (
    <Pressable
      disabled={!url}
      onPress={() => url && void Linking.openURL(url)}
      accessibilityRole={url ? 'link' : undefined}
      accessibilityLabel={`${label} ${value}`}
      accessibilityHint={url ? `Opens ${label === 'TMDB' ? 'TMDB' : label.startsWith('IMDb') ? 'IMDb' : 'Rotten Tomatoes'}` : undefined}
      style={({ pressed }) => [styles.score, { backgroundColor: colors.bgSurface, borderRadius: radius.panel, borderCurve: 'continuous', opacity: pressed ? 0.7 : 1 }]}
    >
      {logo}
      <Text variant="title" num numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
    </Pressable>
  );
}

/**
 * Where to watch, in your default country or any country in your order
 * (Settings), switched here. The default's providers come with the overview;
 * the other countries are fetched together as soon as the panel shows, so a
 * switch is instant. Until a picked country has loaded, the last list stays
 * up, dimmed, rather than collapsing to a loading line.
 */
export function WhereToWatch({ overview, country, kind, id }: { overview?: Overview; country?: string; kind: 'movie' | 'tv'; id: string }) {
  const prefs = usePreferences();
  const options = [...new Set([country, ...(prefs.data?.countries ?? [])].filter((c): c is string => !!c))];
  const [picked, setPicked] = useState<string>();
  const where = picked && options.includes(picked) ? picked : country;
  const switchable = options.length > 1 && !!overview?.availability;
  const others = options.filter((c) => c !== country);
  const fetched = useQueries({ queries: others.map((c) => titleAvailabilityQuery(kind, id, c, switchable)) });
  const ready = (c?: string) => !!c && (c === country || !!fetched[others.indexOf(c)]?.data);
  // The country whose list was on screen when another was picked, kept up
  // (dimmed) until the picked one has loaded.
  const [before, setBefore] = useState<string>();
  const shown = ready(where) ? where : ready(before) ? before : country;
  const pending = shown !== where && !!fetched[others.indexOf(where ?? '')]?.isPending;
  const failed = shown !== where && !!fetched[others.indexOf(where ?? '')]?.isError;
  const avail =
    shown !== country
      ? (fetched[others.indexOf(shown ?? '')]?.data?.countries?.[shown ?? ''] ?? {})
      : (overview?.availability?.countries?.[country ?? ''] ?? Object.values(overview?.availability?.countries ?? {})[0]);
  const pick = (c: string) => {
    setBefore(shown);
    setPicked(c);
  };
  const streams: Provider[] = [...(avail?.flatrate ?? []), ...(avail?.free ?? []), ...(avail?.ads ?? [])];
  const buy: Provider[] = [...(avail?.rent ?? []), ...(avail?.buy ?? [])].filter((p, i, all) => all.findIndex((x) => x.provider_id === p.provider_id) === i);
  const families = familyMap(useRotation(shown).data?.services);
  if (!streams.length && !buy.length && !switchable) return null;
  // One entry a service, however many ways it is sold; the ones you pay for first.
  const merge = (list: Provider[]) => mergeServices(list, { families, paid: prefs.data?.services });
  return (
    <Panel title={switchable ? 'Where to watch' : `Where to watch${country ? ` in ${country}` : ''}`}>
      {switchable && where ? <MiniSegment options={options.map((c) => [c, c] as [string, string])} value={where} onChange={pick} /> : null}
      {failed ? (
        <Text variant="muted">Couldn&apos;t load where this streams in {where}.</Text>
      ) : (
        <Stale stale={pending}>
          <View style={{ gap: 12 }}>
          {streams.length ? (
            <Services key={shown} services={merge(streams)} />
          ) : pending ? (
            <Text variant="muted">Loading…</Text>
          ) : (
            <Text variant="muted">Not streaming in {where ?? 'this country'}.</Text>
          )}
          {buy.length ? (
            <>
              <Text variant="caption">Rent or buy</Text>
              <Services key={`buy-${shown}`} services={merge(buy)} />
            </>
          ) : null}
          </View>
        </Stale>
      )}
      <Text variant="caption">Data from JustWatch</Text>
    </Panel>
  );
}

export function Charting({ overview }: { overview?: Overview }) {
  const now = overview?.current_positions ?? [];
  const stats = overview?.stats;
  if (!now.length && !stats?.days_on_charts) return null;
  return (
    <Panel title="On the charts">
      {now.length ? <Text variant="caption">Today</Text> : null}
      {now.slice(0, 6).map((c) => (
        <Text key={`${c.country}-${c.provider}-${c.category}`}>
          <Text variant="label" num>
            #{c.rank}
          </Text>{' '}
          {providerName(c.provider ?? '')} · {c.country}
        </Text>
      ))}
      {stats ? <ChartStats stats={stats} /> : null}
    </Panel>
  );
}

function ChartStats({ stats: s }: { stats: NonNullable<Overview['stats']> }) {
  const facts: [string, string][] = [];
  if (s.peak_rank) facts.push(['Peak', `#${s.peak_rank}${s.days_at_number_1 ? ` · ${s.days_at_number_1} days at #1` : ''}`]);
  if (s.days_on_charts) facts.push(['Days charting', String(s.days_on_charts)]);
  if (s.longest_streak_days) facts.push(['Longest run', `${s.longest_streak_days} days`]);
  if (s.countries?.length) facts.push(['Countries', String(s.countries.length)]);
  if (s.debut?.date) facts.push(['Debut', `${shortDay(s.debut.date)}${s.debut.country ? ` · ${s.debut.country}` : ''}`]);
  if (!facts.length) return null;
  return <Facts rows={facts} />;
}

const openLink = (url: string | null) => (url ? void Linking.openURL(url) : undefined);

/** Services by their logo, yours outlined. One sold in several ways opens to name them. */
function Services({ services }: { services: Service[] }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState<string | null>(null);
  const ways = services.find((s) => s.name === open)?.ways;
  return (
    <View style={{ gap: 8 }}>
      <View style={styles.providers}>
        {services.map((s) => {
          const several = s.ways.length > 1;
          return (
            <Pressable
              key={s.name}
              accessibilityRole={several ? 'button' : s.link ? 'link' : undefined}
              accessibilityState={several ? { expanded: open === s.name } : undefined}
              accessibilityLabel={[s.name, s.mine ? 'one of your services' : '', several ? `${s.ways.length} ways` : ''].filter(Boolean).join(', ')}
              onPress={() => (several ? setOpen(open === s.name ? null : s.name) : openLink(s.link))}
              style={styles.provider}
            >
              {/* The outline is around the logo, not on it: a border would cut into the artwork. */}
              <View style={[styles.logoRing, { borderColor: s.mine ? colors.accentYours : 'transparent' }]}>
                {s.logo ? (
                  <Image source={{ uri: tmdbImage(s.logo, 'w92')! }} style={[styles.logo, { borderColor: colors.posterHairline }]} />
                ) : (
                  <View style={[styles.logo, { backgroundColor: colors.bgElevated }]} />
                )}
              </View>
              <Text variant="caption" numberOfLines={2} style={styles.providerName}>
                {s.name}
              </Text>
              {several ? (
                <Text variant="caption" num style={{ color: open === s.name ? colors.textPrimary : colors.textMuted }}>
                  {s.ways.length} ways
                </Text>
              ) : null}
            </Pressable>
          );
        })}
      </View>
      {ways ? (
        <Animated.View key={open} entering={FadeIn.duration(duration.base)}>
          {ways.map((w) => (
            <Pressable key={w.name} accessibilityRole={w.link ? 'link' : undefined} onPress={() => openLink(w.link)} style={styles.way}>
              <Text style={{ flex: 1 }}>{w.name}</Text>
              {w.mine ? (
                <Text variant="label" style={{ color: colors.accentYours }}>
                  Yours
                </Text>
              ) : null}
            </Pressable>
          ))}
        </Animated.View>
      ) : null}
    </View>
  );
}

/** The facts and the synopsis. */
export function About({ metadata: m, kind }: { metadata?: Metadata; kind: 'movie' | 'tv' }) {
  if (!m) return null;
  const rows: [string, string][] = [];
  if (kind === 'tv') {
    if (m.status) rows.push(['Status', m.status]);
    if (m.networks?.length) rows.push([m.networks.length > 1 ? 'Networks' : 'Network', m.networks.join(', ')]);
    if (m.release_date) rows.push(['First aired', shortDay(m.release_date)]);
    if (m.last_air_date) rows.push(['Last aired', shortDay(m.last_air_date)]);
    if (m.number_of_seasons) rows.push(['Seasons', String(m.number_of_seasons)]);
    if (m.number_of_episodes) rows.push(['Episodes', String(m.number_of_episodes)]);
    if (m.runtime) rows.push(['Episode length', runtimeText(m.runtime)]);
  } else {
    if (m.release_date) rows.push(['Released', shortDay(m.release_date)]);
    if (m.runtime) rows.push(['Runtime', runtimeText(m.runtime)]);
    if (m.status && m.status !== 'Released') rows.push(['Status', m.status]);
  }
  if (m.genres?.length) rows.push(['Genres', m.genres.join(', ')]);
  if (m.original_language) rows.push(['Language', m.original_language.toUpperCase()]);
  if (m.origin_countries?.length) rows.push(['Country', m.origin_countries.join(', ')]);
  if (m.production_companies?.length) rows.push(['Studios', m.production_companies.slice(0, 3).join(', ')]);
  if (!m.overview && !rows.length) return null;
  return (
    <Panel title="About">
      {m.overview ? <Text>{m.overview}</Text> : null}
      {rows.length ? <Facts rows={rows} /> : null}
    </Panel>
  );
}

function Facts({ rows }: { rows: [string, string][] }) {
  return (
    <View style={{ gap: 6 }}>
      {rows.map(([k, v]) => (
        <View key={k} style={styles.fact}>
          <Text variant="caption" style={{ width: 110 }}>
            {k}
          </Text>
          <Text variant="body" style={{ flex: 1 }} num>
            {v}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** The hero's shape while a show loads: the artwork's space, then poster and text lines at their real size. */
export function HeroSkeleton({ above = 0 }: { above?: number }) {
  const size = useHeroSize();
  return (
    <View style={[styles.heroRow, { paddingTop: size.over - above }]}>
      <Skeleton width={size.poster} height={size.poster * 1.5} radius={size.poster > 100 ? 12 : 8} />
      <View style={[styles.heroText, { justifyContent: 'flex-end' }]}>
        <Skeleton width="80%" height={28} />
        <Skeleton width="55%" height={16} />
        <Skeleton width="65%" height={16} />
      </View>
    </View>
  );
}

/** What a title's details hold while they load: the scores row, then a panel. */
export function DetailSkeleton({ testID }: { testID?: string }) {
  return (
    <SkeletonGroup testID={testID} style={{ gap: 16 }}>
      <View style={styles.scores}>
        <Skeleton width="32%" height={64} radius={14} />
        <Skeleton width="32%" height={64} radius={14} />
        <Skeleton width="32%" height={64} radius={14} />
      </View>
      <Skeleton width="100%" height={160} radius={18} />
    </SkeletonGroup>
  );
}

const styles = StyleSheet.create({
  top10: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  // Top-aligned: the poster stays in the same place however tall the text beside it grows.
  hero: { flexDirection: 'row', gap: 16, padding: 16, alignItems: 'flex-start', overflow: 'hidden' },
  heroWide: { padding: 24, gap: 24 },
  art: { position: 'absolute', overflow: 'hidden', pointerEvents: 'none' },
  heroRow: { flexDirection: 'row', gap: 14 },
  heroActions: { marginTop: 14, gap: 6 },
  heroText: { flex: 1, gap: 6 },
  logoBox: { width: '100%', height: 64 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  metaWrapped: { flexWrap: 'wrap', rowGap: 4 },
  // One row of equal boxes, however many sources there are (up to four).
  scores: { flexDirection: 'row', gap: 8 },
  score: { flex: 1, minWidth: 0, paddingVertical: 12, paddingHorizontal: 12, gap: 6, alignItems: 'flex-start' },
  providers: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  provider: { alignItems: 'center', gap: 4, width: 76 },
  providerName: { width: 76, textAlign: 'center' },
  logoRing: { padding: 2, borderWidth: 2, borderRadius: 16, borderCurve: 'continuous' },
  way: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  logo: { width: 48, height: 48, borderRadius: 12, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth },
  fact: { flexDirection: 'row', gap: 12, alignItems: 'baseline' },
});
