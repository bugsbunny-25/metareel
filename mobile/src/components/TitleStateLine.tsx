import { StyleSheet, View } from 'react-native';

import type { TitleState } from '@/data/title-state';
import { useTheme } from '@/theme';

import { Icon } from './Icon';
import { Text } from './Text';

/** Where you stand with a title, in words: "✓ Watched · ★★★★ · 12 Nov". Nothing when there's nothing to say. */
export function TitleStateLine({ state, short }: { state: TitleState; short?: boolean }) {
  const { colors } = useTheme();
  const text = short ? state.short : state.text;
  if (!text) return null;
  return (
    <View style={styles.line}>
      {state.watched ? <Icon name="check" size={14} color={colors.accentYours} /> : null}
      <Text variant="caption" num numberOfLines={1} style={[styles.text, { color: colors.accentYours }]}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  text: { flexShrink: 1 },
});
