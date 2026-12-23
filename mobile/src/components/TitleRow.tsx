import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { pressPrefetch } from '@/data/prefetch';
import type { OutboxItem } from '@/offline';
import { useTheme } from '@/theme';

import { Poster } from './Poster';
import { saveActions } from './SaveLine';
import { Text } from './Text';

/** A poster, a title and a line under it as one button, with an optional control beside it. */
export function TitleRow({
  poster,
  title,
  subtitle,
  right,
  onPress,
  accent,
  selected,
  kind,
  tmdbId,
  prefetch = true,
  sharedTag,
  write,
}: {
  poster?: string | null;
  title: string;
  subtitle?: ReactNode;
  right?: ReactNode;
  onPress?: () => void;
  accent?: string;
  /** The row shown in the detail pane beside the list. */
  selected?: boolean;
  /** With tmdbId: the Top 10 badge on the poster when the title charts today. */
  kind?: string | null;
  tmdbId?: string | null;
  /** False when the row opens something other than the title overview (e.g. an episode). */
  prefetch?: boolean;
  /** From usePosterTag, when the row opens the title page. */
  sharedTag?: string;
  /** The write the row's control made: a refused one adds Retry and Discard to the row's actions. */
  write?: OutboxItem;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.row, selected && { backgroundColor: colors.bgElevated, marginHorizontal: -8, paddingHorizontal: 8, borderRadius: 12, borderCurve: 'continuous' }]}>
      <Pressable
        // A finger on the row starts the title's overview (after a short delay; a scroll cancels it).
        {...(onPress && prefetch ? pressPrefetch(kind, tmdbId) : null)}
        onPress={onPress}
        disabled={!onPress}
        accessibilityRole={onPress ? 'button' : undefined}
        accessibilityState={selected ? { selected: true } : undefined}
        {...saveActions(write)}
        style={({ pressed }) => [styles.main, { opacity: pressed ? 0.75 : 1 }]}
      >
        <Poster path={poster} title={title} width={44} kind={kind} tmdbId={tmdbId} sharedTag={sharedTag} />
        <View style={styles.text}>
          <Text variant="label" numberOfLines={2} style={accent ? { color: accent } : undefined}>
            {title}
          </Text>
          {typeof subtitle === 'string' ? (
            <Text variant="muted" numberOfLines={2}>
              {subtitle}
            </Text>
          ) : (
            subtitle
          )}
        </View>
      </Pressable>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  text: { flex: 1, gap: 2 },
});
