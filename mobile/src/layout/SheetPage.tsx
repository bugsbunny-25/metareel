import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { useTheme } from '@/theme';

/**
 * P6: a page in a form sheet: its name, one action or Close, and what scrolls under them. The
 * header is the scroll view's sticky first row: iOS lays out a sheet's first scroll view from its top
 * edge, over a sibling. `footer` floats at the bottom.
 */
export function SheetPage({ title, right, footer, children }: { title: string; right?: ReactNode; footer?: ReactNode; children: ReactNode }) {
  const { colors, gutter } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    // No view around them: iOS sizes the sheet's scroll view by its place among its siblings, and a
    // background view before it left it no height at all.
    <>
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.bgSurface }}
        stickyHeaderIndices={[0]}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ paddingBottom: insets.bottom + (footer ? 96 : 24) }}
      >
        {/* The row is inside: a sticky row's own direction is lost. */}
        <View style={{ backgroundColor: colors.bgSurface }}>
          <View style={[styles.head, { paddingHorizontal: gutter.compact }]}>
            <Text variant="title" accessibilityRole="header" numberOfLines={2} style={{ flex: 1 }}>
              {title}
            </Text>
            {right}
            <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Close" style={[styles.close, { backgroundColor: colors.bgElevated }]}>
              <Icon name="close" size={18} color={colors.textPrimary} />
            </Pressable>
          </View>
        </View>
        <View style={{ paddingHorizontal: gutter.compact, gap: 18 }}>{children}</View>
      </ScrollView>
      {footer ? <View collapsable={false} style={[styles.footer, { backgroundColor: colors.bgSurface, paddingHorizontal: gutter.compact, paddingBottom: insets.bottom + 12 }]}>{footer}</View> : null}
    </>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 22, paddingBottom: 12 },
  close: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingTop: 12 },
});
