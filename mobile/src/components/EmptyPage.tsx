import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { loadedPosters } from '@/data/loaded-posters';
import { fadeOut } from '@/lib/motion';
import { queryClient } from '@/query/client';

import { Button } from './Button';
import { Poster } from './Poster';
import { Text } from './Text';

export type EmptyPageProps = {
  heading: string;
  text: string;
  /** The one next step. When a filter emptied the page it clears that filter; none while data is still being collected. */
  action?: { title: string; onPress: () => void };
  /** Fan posters of this kind above it, if the app has loaded any. */
  art?: 'movie' | 'tv' | 'any';
  /** The first item is here: the page fades as it's taken away. */
  leaving?: boolean;
};

/** A page with nothing on it: one heading, one sentence, one button. */
export function EmptyPage({ heading, text, action, art, leaving }: EmptyPageProps) {
  // As it opens: a poster that loads later doesn't push the words down.
  const [posters] = useState(() => (art ? loadedPosters(queryClient, art === 'any' ? undefined : art) : []));
  const fan = posters.length === 3 ? FAN : FAN.slice(1);
  return (
    <Animated.View exiting={leaving ? fadeOut : undefined} style={styles.page}>
      {posters.length ? (
        <View style={styles.fan} aria-hidden importantForAccessibility="no-hide-descendants" testID="empty-posters">
          {(posters.length === 3 ? [posters[1], posters[0], posters[2]] : posters).map((p, i) => (
            <View key={p.path} style={fan[i]}>
              <Poster path={p.path} title={p.title} width={84} />
            </View>
          ))}
        </View>
      ) : null}
      <Text variant="title" accessibilityRole="header" style={styles.centre}>
        {heading}
      </Text>
      <Text variant="muted" style={styles.centre}>
        {text}
      </Text>
      {action ? (
        <View style={styles.action}>
          <Button title={action.title} onPress={action.onPress} />
        </View>
      ) : null}
    </Animated.View>
  );
}

/** Left, middle (in front), right. */
const FAN = [
  { transform: [{ rotate: '-8deg' }], marginRight: -20, marginTop: 6 },
  { zIndex: 1 },
  { transform: [{ rotate: '8deg' }], marginLeft: -20, marginTop: 6 },
];

const styles = StyleSheet.create({
  page: { alignItems: 'center', gap: 8, paddingTop: 32, paddingHorizontal: 8, width: '100%', maxWidth: 420, alignSelf: 'center' },
  fan: { flexDirection: 'row', justifyContent: 'center', marginBottom: 10 },
  centre: { textAlign: 'center' },
  action: { marginTop: 8 },
});
