import { StyleSheet, View } from 'react-native';

import { useTop10Of } from '@/data/top10now';
import { useTheme } from '@/theme';

import { PosterImage } from './PosterImage';
import { Text } from './Text';
import { Top10Badge } from './Top10Badge';

/**
 * A 2:3 poster with the hairline the web uses; initials when there is none.
 * kind + tmdbId put the Top 10 badge on a title charting in your country
 * today (chart screens leave them out: the chart says so already).
 */
export function Poster({
  path,
  title,
  width = 56,
  kind,
  tmdbId,
  sharedTag,
}: {
  path?: string | null;
  title?: string;
  width?: number;
  kind?: string | null;
  tmdbId?: string | null;
  /** From usePosterTag: the artwork moves to or from the title page. */
  sharedTag?: string;
}) {
  const { colors } = useTheme();
  const top = useTop10Of(kind, tmdbId);
  const radius = width > 100 ? 12 : 8;
  const box = { width, height: Math.round(width * 1.5), borderRadius: radius, borderCurve: 'continuous' as const };
  return (
    <View style={[box, styles.wrap, { backgroundColor: colors.bgElevated, borderColor: colors.posterHairline }]}>
      {path ? (
        <PosterImage path={path} width={width} radius={radius} sharedTag={sharedTag} />
      ) : (
        <Text variant="caption" style={{ textAlign: 'center' }}>
          {(title ?? '')
            .split(/\s+/)
            .slice(0, 2)
            .map((w) => w[0])
            .join('')}
        </Text>
      )}
      {top ? (
        <View style={[styles.badge, width < 60 && { top: 2, right: 2 }]}>
          <Top10Badge size={width < 60 ? 16 : width < 110 ? 22 : 28} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { position: 'absolute', top: 5, right: 5 },
  wrap: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
});
