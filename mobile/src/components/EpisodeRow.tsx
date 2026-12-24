import { StyleSheet, View } from 'react-native';

import type { components } from '@/api/schema';
import { nameAfterCode } from '@/data/spoilers';
import { useHides } from '@/data/use-hides';

import { Text } from './Text';

type Episode = components['schemas']['UpNextEpisode'];

export function episodeCode(e: Pick<Episode, 'season_number' | 'episode_number'>): string {
  const pad = (n?: number) => String(n ?? 0).padStart(2, '0');
  return `S${pad(e.season_number)} E${pad(e.episode_number)}`;
}

export function EpisodeRow({ episode }: { episode: Episode }) {
  const name = nameAfterCode(episode, useHides());
  return (
    <View style={styles.row} accessible accessibilityLabel={[episode.show_title, episodeCode(episode), name].filter(Boolean).join(', ')}>
      <Text variant="label" numberOfLines={1}>
        {episode.show_title}
      </Text>
      <Text variant="muted" numberOfLines={1}>
        <Text variant="muted" num>
          {episodeCode(episode)}
        </Text>
        {name ? ` · ${name}` : ''}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({ row: { gap: 2, paddingVertical: 6 } });
