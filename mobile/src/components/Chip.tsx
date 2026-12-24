import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';

import { BUSY_DELAY, useDelayed } from '@/lib/motion';
import { useTheme } from '@/theme';

import { Icon } from './Icon';
import { PressScale } from './PressScale';
import { CHROME_MAX_SCALE, Text } from './Text';

/** A selectable pill; selected is the white primary, like the web's chips. Pressing scales it a little (PressScale). */
export function Chip({
  label,
  selected,
  onPress,
  leading,
  disabled,
  role,
  onRemove,
}: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  leading?: ReactNode;
  /** While a choice is being saved, so a second tap can't race it. */
  disabled?: boolean;
  /** 'radio' or 'checkbox' for a choice in a group. */
  role?: 'radio' | 'checkbox';
  /** A choice that is on, shown to be taken off: a tap anywhere removes it. */
  onRemove?: () => void;
}) {
  const { colors } = useTheme();
  const press = onRemove ?? onPress;
  // A quick save doesn't flash every chip.
  const dim = useDelayed(!!disabled, BUSY_DELAY);
  return (
    <PressScale
      accessibilityRole={role ?? (press ? 'button' : undefined)}
      accessibilityState={role ? { checked: !!selected, disabled: !!disabled } : { selected: !!selected, disabled: !!disabled }}
      accessibilityLabel={onRemove ? `Remove ${label}` : undefined}
      onPress={press}
      disabled={disabled || !press}
      style={({ pressed }) => [
        styles.chip,
        leading ? styles.withLeading : null,
        { backgroundColor: selected ? colors.accentPrimary : colors.bgElevated, opacity: dim ? 0.6 : pressed && press ? 0.8 : 1 },
      ]}
    >
      {leading}
      <Text variant="label" maxFontSizeMultiplier={CHROME_MAX_SCALE} style={{ color: selected ? colors.accentOn : colors.textPrimary, fontSize: 14 }}>
        {label}
      </Text>
      {onRemove ? <Icon name="close" size={14} color={selected ? colors.accentOn : colors.textPrimary} /> : null}
    </PressScale>
  );
}

const styles = StyleSheet.create({
  chip: { minHeight: 36, paddingHorizontal: 14, borderRadius: 18, justifyContent: 'center', flexDirection: 'row', alignItems: 'center', gap: 8 },
  withLeading: { paddingLeft: 5 },
});
