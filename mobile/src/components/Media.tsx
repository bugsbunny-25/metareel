import { type Href, Link } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { pressPrefetch } from '@/data/prefetch';
import { useTop10Of } from '@/data/top10now';
import { tmdbKind } from '@/lib/format';
import { duration, ROLL_NUMBER } from '@/lib/motion';
import { rowFocusRef } from '@/lib/row-focus';
import type { OutboxItem } from '@/offline';
import { onArtwork, useTheme } from '@/theme';

import { DoneBookmark, TickMark, type TickState } from './Drawn';
import { Icon } from './Icon';
import { PosterImage } from './PosterImage';
import { ProgressBar } from './ProgressBar';
import { RatingLogo } from './RatingLogo';
import { Roll } from './Roll';
import { saveActions } from './SaveLine';
import { CHROME_MAX_SCALE, Text } from './Text';
import { openTitleMenu, useTitleActions } from './TitleActions';
import { Top10Badge } from './Top10Badge';

const arrive = FadeIn.duration(duration.fast);

/** Font scale from which text counts as large (iOS XXXL is 1.35, the accessibility sizes 1.65 up). */
const LARGE_TEXT_SCALE = 1.3;

// The pieces the TV and Movies tabs are built from: an artwork-led card for
// the list view, a poster tile for the grid, a countdown and a tick.

/**
 * A row card: the poster flush on the left, text in the middle, an action on
 * the right (beside the row's own button, so VoiceOver reaches both), and an
 * optional progress line along the bottom edge.
 */
export function MediaCard({
  poster,
  title,
  kind,
  tmdbId,
  onPress,
  selected,
  right,
  children,
  accessibilityLabel,
  sharedTag,
  percent,
  write,
}: {
  poster?: string | null;
  title: string;
  onPress?: () => void;
  selected?: boolean;
  right?: ReactNode;
  children: ReactNode;
  accessibilityLabel?: string;
  /** With tmdbId: the Top 10 badge when the title charts today. */
  kind?: string | null;
  tmdbId?: string | null;
  /** From usePosterTag, when a tap opens the title page. */
  sharedTag?: string;
  /** 0-100; a line along the bottom edge when given. */
  percent?: number;
  /** The write the row's action made: a refused one adds Retry and Discard to the row's actions. */
  write?: OutboxItem;
}) {
  const { colors, radius } = useTheme();
  const top = useTop10Of(kind, tmdbId);
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: selected ? colors.bgElevated : colors.bgSurface,
          borderRadius: radius.panel,
          borderCurve: 'continuous',
          borderColor: selected ? colors.borderStrong : 'transparent',
        },
      ]}
    >
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={selected ? { selected: true } : undefined}
        {...saveActions(write)}
        style={({ pressed }) => [styles.main, { opacity: pressed ? 0.8 : 1 }]}
      >
        <View style={[styles.poster, { backgroundColor: colors.bgElevated }]}>
          {poster ? (
            <PosterImage path={poster} width={72} radius={0} sharedTag={sharedTag} />
          ) : (
            <Text variant="caption" style={{ textAlign: 'center' }}>
              {initials(title)}
            </Text>
          )}
          {top ? (
            <View style={styles.top10}>
              <Top10Badge size={20} />
            </View>
          ) : null}
        </View>
        <View style={styles.body}>{children}</View>
      </Pressable>
      {right ? <View style={styles.right}>{right}</View> : null}
      {percent != null ? (
        <View style={styles.cardLine}>
          <ProgressBar percent={percent} height={3} />
        </View>
      ) : null}
    </View>
  );
}

/** A poster in the grid, with a badge on it, an optional progress bar and the name under it. */
export function PosterTile({
  poster,
  title,
  width,
  kind,
  tmdbId,
  badge,
  badgeSide = 'left',
  percent,
  caption,
  line,
  imdb,
  marked,
  onPress,
  href,
  selected,
  sharedTag,
}: {
  poster?: string | null;
  title: string;
  width: number;
  badge?: string | null;
  badgeSide?: 'left' | 'right';
  /** 0-100; a bar under the poster when given. */
  percent?: number | null;
  caption?: string | null;
  /** A muted line under the name, e.g. "Film · Today". */
  line?: string | null;
  imdb?: number | null;
  /** Marks one of yours: a bookmark that draws as it goes on the watchlist, or a tick. Undefined leaves the corner alone. */
  marked?: 'watchlist' | 'watched' | null;
  onPress?: () => void;
  /** Where the tile goes, as a link: on iOS a long press previews it. Use instead of onPress. */
  href?: Href;
  selected?: boolean;
  /** With tmdbId: the Top 10 badge when the title charts today. */
  kind?: string | null;
  tmdbId?: string | null;
  /** From usePosterTag, when a tap opens the title page. */
  sharedTag?: string;
}) {
  const { colors } = useTheme();
  const top = useTop10Of(kind, tmdbId);
  const actionsFor = useTitleActions();
  // The tile is a fixed width: at accessibility text sizes the title gets a
  // second line, and the text stops growing at CHROME_MAX_SCALE, so a title
  // is never cut to a letter or two.
  const titleLines = useWindowDimensions().fontScale > LARGE_TEXT_SCALE ? 2 : 1;
  const target = tmdbId && kind ? { kind: tmdbKind(kind), id: tmdbId, title, poster } : null;
  // iOS shows the link's own menu on a long press; anything else gets the same as a sheet.
  const sheet = target && !(href && process.env.EXPO_OS === 'ios') ? () => openTitleMenu(target) : undefined;
  const tile = (
    <Pressable
      onLongPress={sheet}
      accessibilityActions={sheet ? [{ name: 'menu', label: 'More' }] : undefined}
      onAccessibilityAction={sheet}
      // A finger on the tile starts the title's overview (after a short delay; a scroll cancels it).
      {...(onPress || href ? pressPrefetch(kind, tmdbId) : null)}
      onPress={onPress}
      accessibilityRole={href ? 'link' : 'button'}
      accessibilityLabel={[title, badge, caption, line, imdb ? `IMDb ${imdb.toFixed(1)}` : '', marked === 'watchlist' ? 'on your watchlist' : marked].filter(Boolean).join(', ')}
      accessibilityState={selected ? { selected: true } : undefined}
      style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}
    >
      {/* The width is on a view of its own: a link drops a style that is a function. */}
      <View style={{ width, gap: 6 }}>
        <View
          style={[
            styles.tile,
            {
              width,
              height: Math.round(width * 1.5),
              backgroundColor: colors.bgElevated,
              borderColor: selected ? colors.textPrimary : colors.posterHairline,
              borderWidth: selected ? 2 : StyleSheet.hairlineWidth,
            },
          ]}
        >
          {poster ? (
            <PosterImage path={poster} width={width} radius={10} sharedTag={sharedTag} />
          ) : (
            <Text variant="caption" style={{ textAlign: 'center', padding: 6 }} numberOfLines={6} maxFontSizeMultiplier={CHROME_MAX_SCALE}>
              {title}
            </Text>
          )}
          {top ? (
            <View style={styles.top10}>
              <Top10Badge size={width < 110 ? 22 : 28} />
            </View>
          ) : null}
          {marked !== undefined ? <Mark marked={marked} /> : null}
          {badge ? (
            <View style={[styles.badge, badgeSide === 'left' ? { left: 6 } : { right: 6 }]}>
              <Roll text={badge} by={ROLL_NUMBER} variant="label" num style={styles.badgeText} maxFontSizeMultiplier={CHROME_MAX_SCALE} />
            </View>
          ) : null}
        </View>
        {percent != null ? <ProgressBar percent={percent} /> : null}
        <View>
          <Text variant="label" numberOfLines={titleLines} maxFontSizeMultiplier={CHROME_MAX_SCALE}>
            {title}
          </Text>
          {caption ? (
            <Text variant="caption" numberOfLines={titleLines} maxFontSizeMultiplier={CHROME_MAX_SCALE} style={{ color: colors.accentYours }}>
              {caption}
            </Text>
          ) : null}
          {line ? (
            <Text variant="caption" num numberOfLines={titleLines} maxFontSizeMultiplier={CHROME_MAX_SCALE}>
              {line}
            </Text>
          ) : null}
          {imdb ? (
            <View style={styles.imdb}>
              <RatingLogo source="imdb" height={11} />
              <Text variant="caption" num maxFontSizeMultiplier={CHROME_MAX_SCALE}>
                {imdb.toFixed(1)}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
  if (!href) return tile;
  return (
    <Link href={href} asChild>
      <Link.Trigger>{tile}</Link.Trigger>
      <Link.Preview />
      {target ? (
        <Link.Menu>
          {actionsFor(target).map((a) => (
            <Link.MenuAction key={a.key} icon={a.sf} onPress={a.onPress}>
              {a.label}
            </Link.MenuAction>
          ))}
        </Link.Menu>
      ) : null}
    </Link>
  );
}

/** Your mark on a poster. The bookmark fades in and draws as the title goes on the watchlist. */
function Mark({ marked }: { marked: 'watchlist' | 'watched' | null }) {
  const { colors } = useTheme();
  if (!marked) return null;
  return (
    <Animated.View entering={arrive} style={[styles.mark, { backgroundColor: colors.accentYours }]}>
      {marked === 'watchlist' ? <DoneBookmark size={13} color={colors.bgCanvas} /> : <Icon name="check" size={13} color={colors.bgCanvas} />}
    </Animated.View>
  );
}

/** Days to go, large, with the unit under it. */
export function Countdown({ days }: { days: number }) {
  const { colors } = useTheme();
  const big = days <= 0 ? 'Today' : days === 1 ? '1' : String(days);
  const unit = days <= 0 ? '' : days === 1 ? 'day' : 'days';
  return (
    <View style={{ alignItems: 'flex-end', minWidth: 52 }} accessible accessibilityLabel={days <= 0 ? 'Today' : `in ${days} ${unit}`}>
      <Roll text={big} by={ROLL_NUMBER} variant={days <= 0 ? 'heading' : 'title'} num style={{ fontSize: days <= 0 ? 18 : 28, lineHeight: 32 }} />
      {unit ? (
        <Text variant="caption" style={{ textTransform: 'uppercase', letterSpacing: 0.6, color: colors.textMuted }}>
          {unit}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * The round "mark watched" button. Tapped, its tick draws itself in a dashed
 * ring until the server has it (saving), then a solid one (saved); it takes
 * no second tap in either.
 */
export function TickButton({ label, state = 'idle', onPress, focusKey }: { label: string; state?: TickState; onPress: () => void; /** The row's key: the screen reader comes here when the row before it leaves. */ focusKey?: string }) {
  const { colors } = useTheme();
  const busy = state === 'saving';
  const off = state !== 'idle';
  return (
    <Pressable
      ref={rowFocusRef(focusKey)}
      disabled={off}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy, disabled: off }}
      hitSlop={8}
      style={({ pressed }) => [styles.tick, { opacity: pressed ? 0.8 : 1 }]}
    >
      <TickMark
        state={state}
        size={44}
        idle={
          <View style={[styles.tickIdle, { backgroundColor: colors.accentPrimary }]}>
            <Icon name="check" size={22} color={colors.accentOn} />
          </View>
        }
      />
    </Pressable>
  );
}

/** A small uppercase pill (Premiere, Finale). */
export function Badge({ text }: { text: string }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.pill, { backgroundColor: colors.accentPrimary }]}>
      <Text variant="caption" maxFontSizeMultiplier={CHROME_MAX_SCALE} style={{ color: colors.accentOn, fontSize: 11, letterSpacing: 0.6, textTransform: 'uppercase' }}>
        {text}
      </Text>
    </View>
  );
}

function initials(title: string) {
  return title
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('');
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'stretch', overflow: 'hidden', minHeight: 108, borderWidth: 1 },
  main: { flex: 1, flexDirection: 'row', alignItems: 'stretch' },
  cardLine: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  poster: { width: 72, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  body: { flex: 1, paddingVertical: 12, paddingHorizontal: 14, gap: 4, justifyContent: 'center' },
  right: { paddingRight: 14, justifyContent: 'center' },
  tile: { borderRadius: 10, borderCurve: 'continuous', overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  top10: { position: 'absolute', top: 5, right: 5 },
  badge: { position: 'absolute', bottom: 6, backgroundColor: 'rgba(11,11,12,0.78)', borderRadius: 8, borderCurve: 'continuous', paddingHorizontal: 7, paddingVertical: 3 },
  mark: { position: 'absolute', top: 6, left: 6, width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  imdb: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  badgeText: { color: onArtwork, fontSize: 12.5 },
  tick: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  tickIdle: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  pill: { borderRadius: 6, borderCurve: 'continuous', paddingHorizontal: 6, paddingVertical: 2, alignSelf: 'flex-start' },
});
