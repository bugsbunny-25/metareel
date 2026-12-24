import { router, useLocalSearchParams } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { useTitleActions } from '@/components/TitleActions';
import { useTheme } from '@/theme';

/** What a long press on a poster offers, where the system has no menu of its own for it. */
export default function TitleMenu() {
  const p = useLocalSearchParams<{ kind: 'movie' | 'tv'; id: string; title: string; poster?: string; list?: string; listName?: string; position?: string }>();
  const { colors, gutter } = useTheme();
  const insets = useSafeAreaInsets();
  const actions = useTitleActions()(
    { kind: p.kind, id: p.id, title: p.title, poster: p.poster || null },
    p.list ? { id: Number(p.list), name: p.listName ?? '', position: Number(p.position) } : undefined,
  );
  return (
    <View style={{ backgroundColor: colors.bgSurface, paddingHorizontal: gutter.compact, paddingTop: 24, paddingBottom: insets.bottom + 12 }}>
      <Text variant="heading" accessibilityRole="header" numberOfLines={2} style={{ marginBottom: 6 }}>
        {p.title}
      </Text>
      {actions.map((a) => (
        <Pressable
          key={a.key}
          onPress={() => {
            // This sheet goes first: the next one can't open over it.
            router.back();
            a.onPress();
          }}
          accessibilityRole="button"
          style={({ pressed }) => [styles.row, { opacity: pressed ? 0.7 : 1 }]}
        >
          <Icon name={a.icon} size={20} color={colors.textPrimary} />
          <Text variant="label" style={{ fontSize: 16, lineHeight: 22, flexShrink: 1 }}>
            {a.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({ row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 52 } });
