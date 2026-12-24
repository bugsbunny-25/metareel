import type { ReactNode } from 'react';
import { ActivityIndicator, type PressableProps, StyleSheet } from 'react-native';

import { BUSY_DELAY, useDelayed } from '@/lib/motion';
import { useTheme } from '@/theme';

import { PressScale } from './PressScale';
import { Roll } from './Roll';

/**
 * White primary action (the only coloured control), or a quiet surface button.
 * A changed label rolls. busy disables it at once and shows a spinner after BUSY_DELAY. Pressing scales it a little (PressScale).
 */
export function Button({
  title,
  kind = 'primary',
  busy,
  disabled,
  grow,
  icon,
  saving,
  back,
  ...rest
}: Omit<PressableProps, 'style'> & {
  title: string;
  kind?: 'primary' | 'quiet';
  busy?: boolean;
  /** Fill the row (a screen's action buttons): side by side they share it, wrapped they're each full width. */
  grow?: boolean;
  icon?: ReactNode;
  /** The result already shows but isn't on the server yet: a dashed outline. */
  saving?: boolean;
  /** The label is going back to what it was (the server refused): it rolls the other way. */
  back?: boolean;
}) {
  const { colors } = useTheme();
  const primary = kind === 'primary';
  // Disabled at once; the spinner replaces the label only if the work is slow.
  const spinner = useDelayed(!!busy, BUSY_DELAY);
  return (
    <PressScale
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled || !!busy, busy: !!busy || !!saving }}
      disabled={disabled || busy}
      style={({ pressed }) => [
        styles.base,
        grow && styles.grow,
        { backgroundColor: primary ? colors.accentPrimary : colors.bgElevated, opacity: disabled && !saving ? 0.5 : pressed ? 0.85 : 1 },
        saving ? { borderColor: colors.accentYours, borderStyle: 'dashed' } : null,
      ]}
      {...rest}
    >
      {spinner ? (
        <ActivityIndicator testID="button-spinner" color={primary ? colors.accentOn : colors.textPrimary} />
      ) : (
        <>
          {icon}
          <Roll center text={title} back={back} variant="label" numberOfLines={1} style={{ color: primary ? colors.accentOn : colors.textPrimary, fontSize: 16, lineHeight: 21 }} />
        </>
      )}
    </PressScale>
  );
}

const styles = StyleSheet.create({
  base: { flexDirection: 'row', gap: 8, minHeight: 48, borderRadius: 24, borderWidth: 1.5, borderColor: 'transparent', paddingHorizontal: 18.5, alignItems: 'center', justifyContent: 'center' },
  grow: { flexGrow: 1, minWidth: 120 },
});
