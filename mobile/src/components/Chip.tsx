import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';

import { BUSY_DELAY, useDelayed } from '@/lib/motion';
import { useTheme } from '@/theme';

import { PressScale } from './PressScale';
import { CHROME_MAX_SCALE, Text } from './Text';

/** A selectable pill; selected is the white primary, like the web's chips. Pressing scales it a little (PressScale). */
export function Chip({
  label,
  selected,
  onPress,
  leading,
  disabled,
}: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  leading?: ReactNode;
  /** While a choice is being saved, so a second tap can't race it. */
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  // A quick save doesn't flash every chip.
  const dim = useDelayed(!!disabled, BUSY_DELAY);
  return (
    <PressScale
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityState={{ selected: !!selected, disabled: !!disabled }}
      onPress={onPress}
      disabled={disabled || !onPress}
      style={({ pressed }) => [
        styles.chip,
        leading ? styles.withLeading : null,
        { backgroundColor: selected ? colors.accentPrimary : colors.bgElevated, opacity: dim ? 0.6 : pressed && onPress ? 0.8 : 1 },
      ]}
    >
      {leading}
      <Text variant="label" maxFontSizeMultiplier={CHROME_MAX_SCALE} style={{ color: selected ? colors.accentOn : colors.textPrimary, fontSize: 14 }}>
        {label}
      </Text>
    </PressScale>
  );
}

const styles = StyleSheet.create({
  chip: { minHeight: 36, paddingHorizontal: 14, borderRadius: 18, justifyContent: 'center', flexDirection: 'row', alignItems: 'center', gap: 8 },
  withLeading: { paddingLeft: 5 },
});
