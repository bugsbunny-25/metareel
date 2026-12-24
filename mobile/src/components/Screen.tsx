import { Stack } from 'expo-router';
import { type ComponentRef, type PropsWithChildren, useRef } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View, type ViewProps } from 'react-native';
import Animated, { type AnimatedProps } from 'react-native-reanimated';

import { nativeRootHeader, type RootAction, RootActions, RootTitle, useRootScroll, useRootSideInsets } from '@/layout/root-header';
import { useTabBarSpace } from '@/layout/tab-bar-space';
import { useTabScrollToTop } from '@/layout/tab-scroll';
import { useWindowClass } from '@/layout/window-class';
import { useTheme } from '@/theme';

import { Text } from './Text';

/**
 * A scrolling screen on the canvas with the gutter for the window class.
 * Screens pad the top, the bottom under Android's floating bar
 * (useTabBarSpace) and the sides
 * (a landscape notch or Dynamic Island, see useRootSideInsets).
 */
export function Screen({
  title,
  tab,
  actions = [],
  children,
  refreshing,
  onRefresh,
}: PropsWithChildren<{
  title: string;
  /** Tab route name (e.g. '(home)') so tapping the active tab scrolls to top on Android. */
  tab?: string;
  actions?: RootAction[];
  refreshing?: boolean;
  onRefresh?: () => void;
}>) {
  const { colors, gutter } = useTheme();
  const barSpace = useTabBarSpace();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  useTabScrollToTop(tab, () => scrollRef.current?.scrollTo({ y: 0, animated: true }));
  const scroll = useRootScroll();
  const wc = useWindowClass();
  const pad = wc === 'compact' ? gutter.compact : 24;
  const side = useRootSideInsets();
  return (
    <ScrollView
      ref={scrollRef}
      style={{ backgroundColor: colors.bgCanvas }}
      contentInsetAdjustmentBehavior={scroll.contentInsetAdjustmentBehavior}
      contentContainerStyle={[
        {
          paddingTop: scroll.paddingTop,
          paddingBottom: 32 + barSpace,
          paddingLeft: pad + side.left,
          paddingRight: pad + side.right,
        },
      ]}
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.textMuted} /> : undefined}
    >
      <View style={styles.column}>
        {nativeRootHeader ? (
          <RootActions actions={actions} />
        ) : (
          <View style={styles.header}>
            <RootTitle>{title}</RootTitle>
            <RootActions actions={actions} />
          </View>
        )}
        {children}
      </View>
    </ScrollView>
  );
}

export const PANEL_GAP = 10;

/** A rounded panel on the surface step (no hairlines between sections). */
export function Panel({ children, title, layout, entering }: PropsWithChildren<{ title?: string } & Pick<AnimatedProps<ViewProps>, 'layout' | 'entering'>>) {
  const { colors, radius } = useTheme();
  return (
    <Animated.View layout={layout} entering={entering} style={[styles.panel, { backgroundColor: colors.bgSurface, borderRadius: radius.panel, borderCurve: 'continuous' }]}>
      {title ? <Text variant="heading">{title}</Text> : null}
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // Single-column screens stay readable on unfolded and tablet windows;
  // list-detail screens (phase 4) use the width for a second pane instead.
  column: { gap: 16, width: '100%', maxWidth: 760, alignSelf: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 4,
  },
  panel: { padding: 16, gap: PANEL_GAP },
});

/**
 * A pushed screen (not a tab root): the stack's own header carries the
 * title, and the content scrolls on the canvas.
 */
export function DetailScreen({ title, children, refreshing, onRefresh }: PropsWithChildren<{ title: string; refreshing?: boolean; onRefresh?: () => void }>) {
  const { colors, gutter } = useTheme();
  const barSpace = useTabBarSpace();
  return (
    <ScrollView
      style={{ backgroundColor: colors.bgCanvas }}
      contentInsetAdjustmentBehavior="automatic"
      // A Save button under a field works on the first tap with the keyboard up.
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: gutter.compact, paddingBottom: 32 + barSpace }}
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.textMuted} /> : undefined}
    >
      <Stack.Screen options={{ headerTitle: title }} />
      <View style={styles.column}>{children}</View>
    </ScrollView>
  );
}
