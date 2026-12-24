import { StyleSheet, View } from 'react-native';

import type { TitleState } from '@/data/title-state';
import { useTheme } from '@/theme';

import { Icon } from './Icon';
import { Roll } from './Roll';
import { useStackedLine } from './UndoRow';

/** Where you stand with a title, in words: "✓ Watched · ★★★★ · 12 Nov". Nothing when there's nothing to say. */
export function TitleStateLine({ state, short }: { state: TitleState; short?: boolean }) {
  const { colors } = useTheme();
  // Enlarged, it wraps rather than being cut ("Watching · …").
  const largeText = useStackedLine();
  const text = short ? state.short : state.text;
  if (!text) return null;
  return (
    <View key={largeText ? 'wrapped' : 'line'} style={styles.line}>
      {state.watched ? <Icon name="check" size={14} color={colors.accentYours} /> : null}
      <Roll text={text} variant="caption" num numberOfLines={largeText ? undefined : 1} style={{ color: colors.accentYours }} />
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
