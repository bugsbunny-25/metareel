import type { TabTriggerSlotProps } from 'expo-router/ui';
import { Children, type PropsWithChildren } from 'react';
import { Pressable, StyleSheet, View, type ViewProps } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type IconName } from '@/components/Icon';
import { PillFill } from '@/components/PillFill';
import { PressScale } from '@/components/PressScale';
import { CHROME_MAX_SCALE, Text } from '@/components/Text';
import { TAB_BAR_HEIGHT, useTabBarBottom } from '@/layout/tab-bar-space';
import { emitTabScrollToTop } from '@/layout/tab-scroll';
import { layoutTransition } from '@/lib/motion';
import { useTheme } from '@/theme';

/**
 * Android's tabs. On phones, a pill floating over the content with a round
 * search button beside it (as in Google Photos); on medium and expanded
 * windows, a navigation rail. Screens leave room for the floating bar with
 * useTabBarSpace.
 */
export function NavBar({ rail, children, style, ...rest }: PropsWithChildren<ViewProps & { rail: boolean }>) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const bottom = useTabBarBottom();
  const floating = useFloatingSurface();
  const tabs = Children.toArray(children);
  return (
    <View
      {...rest}
      style={[
        style, // TabList's defaults first, so the bar / rail layout wins
        rail
          ? [styles.rail, { backgroundColor: colors.bgSurface, paddingTop: insets.top + 16, paddingLeft: insets.left, paddingBottom: insets.bottom }]
          : [styles.dock, { bottom, paddingLeft: insets.left + 12, paddingRight: insets.right + 12 }],
      ]}
    >
      <Animated.View
        accessibilityRole="tablist"
        layout={rail ? undefined : layoutTransition}
        style={rail ? styles.railTabs : [styles.bar, floating]}
      >
        {tabs.slice(0, -1)}
      </Animated.View>
      {/* The last tab, search, stands beside the others, as iOS's does. */}
      {tabs.at(-1)}
    </View>
  );
}

/** The floating bar's surface: a step above the canvas, with an edge that shows over artwork. */
function useFloatingSurface() {
  const { colors, scheme } = useTheme();
  return { backgroundColor: scheme === 'dark' ? colors.bgElevated : colors.bgSurface, borderColor: colors.borderSubtle };
}

export function NavItem({
  rail,
  tabName,
  label,
  icon,
  isFocused,
  onPress,
  ref: _ref, // the trigger's ref targets a View; the Pressable doesn't need it
  style,
  ...rest
}: TabTriggerSlotProps & { rail: boolean; tabName: string; label: string; icon: IconName }) {
  const { colors } = useTheme();
  const on = !!isFocused;
  const color = rail ? (on ? colors.textPrimary : colors.textMuted) : on ? colors.accentOn : colors.textMuted;
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: on }}
      accessibilityLabel={label}
      {...rest}
      onPress={(e) => {
        if (on) emitTabScrollToTop(tabName);
        onPress?.(e);
      }}
      // TabTrigger's default style first, so the item layout wins.
      style={[typeof style === 'function' ? undefined : style, rail ? styles.railItem : styles.barItem]}
    >
      {rail ? (
        <>
          {/* Material 3's active indicator: a full-radius pill, 56x32 in a rail. */}
          <View style={styles.railPill}>
            <PillFill on={on} color={colors.bgElevated} radius={16} />
            <Icon name={icon} size={24} color={color} />
          </View>
          <RailLabel color={color}>{label}</RailLabel>
        </>
      ) : (
        // Only the selected tab shows its name; the others keep it for TalkBack.
        <Animated.View layout={layoutTransition} style={[styles.barPill, on && styles.barPillOn]}>
          <PillFill on={on} color={colors.accentPrimary} radius={20} />
          <Icon name={icon} size={22} color={color} />
          {on ? (
            <Text variant="label" style={[styles.barLabel, { color }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_MAX_SCALE}>
              {label}
            </Text>
          ) : null}
        </Animated.View>
      )}
    </Pressable>
  );
}

/** The search tab (Discover): the round button beside the bar, or the last thing in the rail. Tapped again, it goes to the field. */
export function NavSearch({ rail, isFocused, onPress, ref: _ref, style, ...rest }: TabTriggerSlotProps & { rail: boolean }) {
  const { colors } = useTheme();
  const floating = useFloatingSurface();
  const on = !!isFocused;
  const press: typeof onPress = (e) => {
    if (on) emitTabScrollToTop('(search)');
    onPress?.(e);
  };
  const tab = { accessibilityRole: 'tab' as const, accessibilityState: { selected: on }, accessibilityLabel: 'Discover and search' };
  if (rail) {
    return (
      <Pressable {...tab} {...rest} onPress={press} style={({ pressed }) => [styles.railItem, styles.railSearch, { opacity: pressed ? 0.7 : 1 }]}>
        <View style={[styles.railPill, { backgroundColor: on ? undefined : colors.bgElevated }]}>
          <PillFill on={on} color={colors.bgElevated} radius={16} />
          <Icon name="search" size={24} color={on ? colors.textPrimary : colors.textMuted} />
        </View>
        <RailLabel color={on ? colors.textPrimary : colors.textMuted}>Discover</RailLabel>
      </Pressable>
    );
  }
  return (
    <Animated.View layout={layoutTransition}>
      <PressScale {...tab} {...rest} onPress={press} style={() => [styles.search, floating]}>
        <PillFill on={on} color={colors.accentPrimary} radius={TAB_BAR_HEIGHT / 2} />
        <Icon name="search" size={24} color={on ? colors.accentOn : colors.textPrimary} />
      </PressScale>
    </Animated.View>
  );
}

function RailLabel({ color, children }: { color: string; children: string }) {
  return (
    <Text variant="caption" style={{ color, fontSize: 12 }} numberOfLines={1} maxFontSizeMultiplier={CHROME_MAX_SCALE}>
      {children}
    </Text>
  );
}

const SHADOW = '0 3px 12px rgba(0, 0, 0, 0.28)';

const styles = StyleSheet.create({
  // Touches beside the bar reach the content under it.
  dock: { position: 'absolute', left: 0, right: 0, zIndex: 1, flexDirection: 'row', justifyContent: 'center', gap: 8, pointerEvents: 'box-none' },
  bar: { height: TAB_BAR_HEIGHT, borderRadius: TAB_BAR_HEIGHT / 2, borderWidth: 1, paddingHorizontal: 7, flexDirection: 'row', flexShrink: 1, boxShadow: SHADOW },
  barItem: { flexDirection: 'row', height: '100%', minWidth: 48, alignItems: 'center', justifyContent: 'center', flexShrink: 1, paddingHorizontal: 0 },
  barPill: { flexDirection: 'row', height: 40, minWidth: 48, alignItems: 'center', justifyContent: 'center', gap: 6, flexShrink: 1 },
  barPillOn: { paddingLeft: 12, paddingRight: 16 },
  barLabel: { flexShrink: 1 },
  search: { width: TAB_BAR_HEIGHT, height: TAB_BAR_HEIGHT, borderRadius: TAB_BAR_HEIGHT / 2, borderWidth: 1, alignItems: 'center', justifyContent: 'center', boxShadow: SHADOW },
  rail: { width: 88, flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-start', gap: 12 },
  railTabs: { alignItems: 'center', gap: 12 },
  railItem: { flexDirection: 'column', alignItems: 'center', gap: 4, minHeight: 56, width: 80, paddingHorizontal: 0 },
  railPill: { width: 56, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  railSearch: { marginTop: 12 },
});
