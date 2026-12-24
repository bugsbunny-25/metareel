import { type Href, Link, router } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { BookmarkButton } from '@/components/BookmarkButton';
import { Icon } from '@/components/Icon';
import { PosterTile } from '@/components/Media';
import { SaveLine } from '@/components/SaveLine';
import { CHROME_MAX_SCALE, Text } from '@/components/Text';
import { TitleRow } from '@/components/TitleRow';
import type { Climber, Coming, Found } from '@/data/discover';
import { providerName } from '@/data/scope';
import { offersWatchlist } from '@/data/title-state';
import { useTitleStates } from '@/data/use-title-state';
import { usePosterTag } from '@/layout/PosterTransition';
import { openTitle, titleHref } from '@/lib/actions';
import { titleWrite, useOutbox } from '@/offline';
import { useTheme } from '@/theme';

import { Face } from './cast-parts';

// The pieces Discover's sections and full pages share: a poster, a dated row, a ranked row, a face.

export type DiscoverPageName = 'new' | 'gems' | 'elsewhere' | 'coming' | 'climbing' | 'longest' | 'netflix' | 'people';
export const discoverHref = (page: DiscoverPageName, params: Record<string, string> = {}): Href => ({ pathname: '/discover/[page]', params: { page, ...params } });

/** A section's heading with a line under it, and All when it has a full page. */
export function SectionHead({ title, hint, all }: { title: string; hint?: string; all?: Href }) {
  const { colors } = useTheme();
  return (
    <View style={styles.head}>
      <View style={{ flex: 1, gap: 1 }}>
        <Text variant="heading" accessibilityRole="header">
          {title}
        </Text>
        {hint ? <Text variant="caption">{hint}</Text> : null}
      </View>
      {all ? (
        <Pressable onPress={() => router.push(all)} accessibilityRole="link" accessibilityLabel={`All of ${title}`} hitSlop={8} style={({ pressed }) => [styles.all, { opacity: pressed ? 0.6 : 1 }]}>
          <Text variant="label" maxFontSizeMultiplier={CHROME_MAX_SCALE} style={{ color: colors.accentYours }}>
            All
          </Text>
          <Icon name="chevron" size={16} color={colors.accentYours} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** What couldn't be read, on one line, with Retry. */
export function RetryLine({ what, onRetry }: { what: string; onRetry: () => unknown }) {
  return (
    <View style={styles.retry} accessibilityRole="alert">
      <Text variant="muted" style={{ flex: 1 }}>
        Couldn&apos;t load {what}.
      </Text>
      <Pressable onPress={() => void onRetry()} accessibilityRole="button" accessibilityLabel={`Retry ${what}`} hitSlop={8} style={styles.retryButton}>
        <Text variant="label" style={{ textDecorationLine: 'underline' }}>
          Retry
        </Text>
      </Pressable>
    </View>
  );
}

/** A title's poster: opens it, says what's yours, and offers the rest on a long press. */
export function FoundTile({ item: t, width, place }: { item: Found; width: number; place: string }) {
  const s = useTitleStates()(t.kind, t.id);
  const tag = usePosterTag()(place, t.key);
  return (
    <PosterTile
      width={width}
      poster={t.poster}
      title={t.title}
      kind={t.kind}
      tmdbId={t.id}
      line={t.line}
      imdb={t.imdb}
      marked={s.onWatchlist ? 'watchlist' : s.watched || s.started ? 'watched' : null}
      sharedTag={tag}
      href={titleHref({ kind: t.kind, id: t.id, title: t.title, poster: t.poster, tag })}
    />
  );
}

/** A bookmark for a title you haven't started; nothing for one you have. */
export function RowBookmark({ kind, id, title, poster }: { kind: 'movie' | 'tv'; id: string; title: string; poster?: string | null }) {
  const s = useTitleStates()(kind, id);
  return offersWatchlist(s) ? <BookmarkButton target={{ kind, id, title, poster }} on={s.onWatchlist} /> : null;
}

/** Something on its way: "The Empress", "S03 E01 · Netflix". */
export function ComingRow({ item: c }: { item: Coming }) {
  const write = titleWrite(useOutbox(), 'watchlist', c.kind, c.id);
  const tag = usePosterTag()('coming', c.key);
  return (
    <TitleRow
      poster={c.poster}
      title={c.title}
      kind={c.kind}
      tmdbId={c.id}
      sharedTag={tag}
      write={write}
      subtitle={write?.status === 'failed' ? <SaveLine item={write} /> : <Text variant="muted">{[c.what, c.service].filter(Boolean).join(' · ')}</Text>}
      onPress={() => openTitle({ kind: c.kind, id: c.id, title: c.title, poster: c.poster, tag })}
      right={<RowBookmark kind={c.kind} id={c.id} title={c.title} poster={c.poster} />}
    />
  );
}

/** A ranked title: its number, poster and name, with anything at the end of the row. */
export function RankRow({ rank, item, line, right, place }: { rank: number; item: { kind: 'movie' | 'tv'; id: string; title: string; poster?: string | null }; line: string; right?: ReactNode; place: string }) {
  const tag = usePosterTag()(place, `${rank}-${item.id}`);
  return (
    <View style={styles.rank} accessible={false}>
      <Text variant="title" num maxFontSizeMultiplier={CHROME_MAX_SCALE} style={styles.number} accessibilityLabel={`Number ${rank}`}>
        {rank}
      </Text>
      <View style={{ flex: 1 }}>
        <TitleRow
          poster={item.poster}
          title={item.title}
          kind={item.id ? item.kind : undefined}
          tmdbId={item.id || undefined}
          sharedTag={tag}
          subtitle={<Text variant="muted">{line}</Text>}
          onPress={item.id ? () => openTitle({ ...item, tag }) : undefined}
          right={right}
        />
      </View>
    </View>
  );
}

export function ClimberRow({ item: c, place }: { item: Climber; place: string }) {
  const { colors } = useTheme();
  return (
    <RankRow
      rank={c.rank}
      item={c}
      place={place}
      line={`${providerName(c.provider)} ${c.shows ? 'shows' : 'films'}`}
      right={
        <Text variant="label" num style={{ color: colors.deltaUp }} accessibilityLabel={`Up ${c.by}`}>
          {'▲'} {c.by}
        </Text>
      }
    />
  );
}

export type ChartPerson = { person_id?: number; name?: string; profile_path?: string | null; titles?: number };
/** Someone on the charts: their face, name and how many titles. */
export function PersonTile({ person: p, width }: { person: ChartPerson; width: number }) {
  const count = p.titles ?? 0;
  const name = p.name ?? '';
  return (
    <Link href={{ pathname: '/person/[id]', params: { id: String(p.person_id) } }} asChild>
      <Pressable accessibilityRole="link" accessibilityLabel={`${name}, ${count} ${count === 1 ? 'title' : 'titles'}`} style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}>
        <View style={[styles.person, { width }]}>
          <Face path={p.profile_path} name={name} size={Math.min(96, width - 8)} />
          <Text variant="label" numberOfLines={2} maxFontSizeMultiplier={CHROME_MAX_SCALE} style={styles.center}>
            {name}
          </Text>
          <Text variant="caption" num maxFontSizeMultiplier={CHROME_MAX_SCALE}>
            {count} {count === 1 ? 'title' : 'titles'}
          </Text>
        </View>
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  all: { flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 44 },
  retry: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  retryButton: { minHeight: 44, justifyContent: 'center' },
  rank: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  number: { width: 30, textAlign: 'center' },
  person: { alignItems: 'center', gap: 6 },
  center: { textAlign: 'center' },
});
