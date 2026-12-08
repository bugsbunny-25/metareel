import type { ErrorBoundaryProps } from 'expo-router';
import { use, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { initialWindowMetrics, SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { useTheme } from '@/theme';

import { Button } from './Button';
import { Text } from './Text';

const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * What a route shows when it throws while rendering: a short message and a
 * "Try again" that re-renders it. Used by the root layout (where the session,
 * query client or safe-area provider may be what failed) and by each tab's
 * stack, so it reads nothing from React context that might be missing:
 * useTheme reads a module store, and the insets fall back to the window's
 * launch metrics when there is no SafeAreaProvider above it.
 */
export function ErrorFallback({ error, retry }: ErrorBoundaryProps) {
  const { colors, gutter } = useTheme();
  const insets = use(SafeAreaInsetsContext) ?? initialWindowMetrics?.insets ?? NO_INSETS;
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    console.warn('Screen failed to render', error);
  }, [error]);

  const onRetry = () => {
    setRetrying(true);
    // retry() re-renders the route; if it throws again this fallback stays
    // mounted with a new error, so the button must work again.
    void retry().finally(() => setRetrying(false));
  };

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: colors.bgCanvas,
          paddingTop: insets.top + 24,
          paddingBottom: insets.bottom + 24,
          paddingLeft: insets.left + gutter.compact,
          paddingRight: insets.right + gutter.compact,
        },
      ]}
    >
      <View style={styles.body} accessibilityRole="alert">
        <Text variant="title" style={styles.center}>
          Something went wrong
        </Text>
        <Text variant="muted" style={styles.center}>
          This screen hit an error. Try again, or go somewhere else and come back.
        </Text>
        {__DEV__ ? (
          <Text variant="caption" style={styles.center} selectable>
            {error.message}
          </Text>
        ) : null}
      </View>
      <Button title="Try again" accessibilityLabel="Try again" accessibilityHint="Reloads this screen" busy={retrying} onPress={onRetry} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 24 },
  body: { gap: 8, maxWidth: 420, alignItems: 'center' },
  center: { textAlign: 'center' },
});
