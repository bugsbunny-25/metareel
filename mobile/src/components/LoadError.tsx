import { StyleSheet, View } from 'react-native';

import { Button } from './Button';
import { Text } from './Text';

/**
 * A screen's (or a section's) data didn't load: why, in the muted voice the
 * app's other "Couldn't load…" lines use, and a "Try again" that refetches.
 * For a failed render, ErrorFallback is the route-level counterpart.
 */
export function LoadError({ message, onRetry, busy }: { message: string; onRetry: () => unknown; busy?: boolean }) {
  return (
    <View style={styles.root} accessibilityRole="alert">
      <Text variant="muted">{message}</Text>
      <Button kind="quiet" title="Try again" accessibilityHint="Loads this again" busy={busy} onPress={() => void onRetry()} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 10 },
});
