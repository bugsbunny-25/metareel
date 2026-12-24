import { useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme';

import { Icon } from './Icon';
import { Text } from './Text';

type Option = { value: string; label: string };
const ROW = 52;

/** One choice from a list too long for chips: "Country ... United States ›". The list opens over the page. */
export function PickRow({ label, value, options, placeholder, disabled, onPick }: { label: string; value: string; options: Option[]; placeholder?: string; disabled?: boolean; onPick: (value: string) => void }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const at = options.findIndex((o) => o.value === value);
  const shown = options[at]?.label ?? placeholder ?? '';
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        disabled={disabled || !options.length}
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${shown}`}
        style={({ pressed }) => [styles.row, { opacity: pressed ? 0.7 : 1 }]}
      >
        <Text style={{ flexShrink: 1 }}>{label}</Text>
        <Text variant="label" numberOfLines={1} style={{ flex: 1, textAlign: 'right', color: colors.accentYours, fontSize: 16 }}>
          {shown}
        </Text>
        <Icon name="chevron" size={14} color={colors.accentYours} />
      </Pressable>
      <Modal visible={open} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setOpen(false)}>
        {/* A modal is a window of its own on Android, with its own insets. */}
        <SafeAreaProvider>
          <Options
            label={label}
            at={at}
            options={options}
            onClose={() => setOpen(false)}
            onPick={(v) => {
              setOpen(false);
              onPick(v);
            }}
          />
        </SafeAreaProvider>
      </Modal>
    </>
  );
}

function Options({ label, at, options, onClose, onPick }: { label: string; at: number; options: Option[]; onClose: () => void; onPick: (value: string) => void }) {
  const { colors, gutter } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bgSurface, paddingTop: process.env.EXPO_OS === 'android' ? insets.top : 0 }}>
      <View style={[styles.head, { paddingHorizontal: gutter.compact }]}>
        <Text variant="title" accessibilityRole="header" style={{ flex: 1 }}>
          {label}
        </Text>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" style={[styles.close, { backgroundColor: colors.bgElevated }]}>
          <Icon name="close" size={18} color={colors.textPrimary} />
        </Pressable>
      </View>
      <FlatList
        data={options}
        keyExtractor={(o) => o.value}
        initialScrollIndex={at > 4 ? at - 2 : 0}
        getItemLayout={(_, index) => ({ length: ROW, offset: ROW * index, index })}
        contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}
        renderItem={({ item, index }) => (
          <Pressable
            onPress={() => onPick(item.value)}
            accessibilityRole="radio"
            accessibilityState={{ checked: index === at }}
            style={({ pressed }) => [styles.option, { paddingHorizontal: gutter.compact, backgroundColor: pressed ? colors.bgElevated : 'transparent' }]}
          >
            <Text numberOfLines={1} maxFontSizeMultiplier={1.6} style={{ flex: 1 }}>
              {item.label}
            </Text>
            {index === at ? <Icon name="check" size={18} color={colors.accentYours} /> : null}
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 20, paddingBottom: 12 },
  close: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, height: ROW },
});
