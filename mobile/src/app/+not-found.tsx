import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { EmptyPage } from '@/components/EmptyPage';
import { useTheme } from '@/theme';

/** A link the app has no page for (an old one, or a mistyped one). */
export default function NotFound() {
  const { colors, gutter } = useTheme();
  return (
    <View style={[styles.page, { backgroundColor: colors.bgCanvas, padding: gutter.compact }]}>
      <EmptyPage heading="Page not found" text="This link doesn't lead anywhere in metareel." action={{ title: 'Go to Tonight', onPress: () => router.replace('/') }} />
    </View>
  );
}

const styles = StyleSheet.create({ page: { flex: 1, justifyContent: 'center' } });
