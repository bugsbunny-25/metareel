import { ActivityIndicator, Pressable, type PressableProps, StyleSheet } from 'react-native';

import { BUSY_DELAY, useDelayed } from '@/lib/motion';
import { useTheme } from '@/theme';

import { Text } from './Text';

/**
 * White primary action (the only coloured control), or a quiet surface button.
 * busy disables it at once and shows a spinner after BUSY_DELAY.
 */
export function Button({
  title,
  kind = 'primary',
  busy,
  disabled,
  grow,
  ...rest
}: PressableProps & {
  title: string;
  kind?: 'primary' | 'quiet';
  busy?: boolean;
  /** Fill the row (a screen's action buttons): side by side they share it, wrapped they're each full width. */
  grow?: boolean;
}) {
  const { colors } = useTheme();
  const primary = kind === 'primary';
  // Disabled at once; the spinner replaces the label only if the work is slow.
  const spinner = useDelayed(!!busy, BUSY_DELAY);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled || !!busy, busy: !!busy }}
      disabled={disabled || busy}
      style={({ pressed }) => [
        styles.base,
        grow && styles.grow,
        { backgroundColor: primary ? colors.accentPrimary : colors.bgElevated, opacity: disabled ? 0.5 : pressed ? 0.85 : 1 },
      ]}
      {...rest}
    >
      {spinner ? (
        <ActivityIndicator testID="button-spinner" color={primary ? colors.accentOn : colors.textPrimary} />
      ) : (
        <Text variant="label" numberOfLines={1} style={{ color: primary ? colors.accentOn : colors.textPrimary, fontSize: 16, lineHeight: 21 }}>
          {title}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { minHeight: 48, borderRadius: 24, paddingHorizontal: 20, alignItems: 'center', justifyContent: 'center' },
  grow: { flexGrow: 1, minWidth: 120 },
});
