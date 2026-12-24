import { Stack, useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { type PropsWithChildren, useState } from 'react';
import { type ScrollView, StyleSheet, View } from 'react-native';
import Animated, { Extrapolation, interpolate, type SharedValue, useAnimatedReaction, useAnimatedRef, useAnimatedStyle, useScrollOffset, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { Text } from '@/components/Text';
import { nativeRootHeader, useDetailScroll, useSideInsets } from '@/layout/root-header';
import { useTabBarSpace } from '@/layout/tab-bar-space';
import { onArtwork, useTheme } from '@/theme';

import { useHeroSize } from './hero-size';

/** The system's bar under the status bar. Fixed: the measured height arrives after the first frame and would move the page. */
const BAR = nativeRootHeader ? 54 : 56;
/** The bar's lower edge is soft, so no line shows while it fades in. */
const SOFT = 24;

type Page = {
  embedded?: boolean;
  /** How far the page has scrolled; negative while it is pulled down (iOS). */
  scroll: SharedValue<number>;
  /** The status bar and the see-through bar over the artwork; 0 beside a list, where neither is over it. */
  bar: number;
  /** The space above the content, which the artwork covers. */
  above: number;
  /** The space at each side of it, which the artwork covers too. */
  bleed: { left: number; right: number };
  /** The artwork is on screen: until then the clock and Back are on the plain page. */
  shown: boolean;
  onShown: () => void;
};

/** Where a film's or show's page is: give it to ArtworkPage, and its parts to Hero. */
export function useArtworkPage(embedded?: boolean): Page {
  const { gutter } = useTheme();
  const insets = useSafeAreaInsets();
  const detail = useDetailScroll(embedded);
  const side = useSideInsets();
  const scroll = useSharedValue(0);
  const [shown, setShown] = useState(false);
  const bar = embedded ? 0 : insets.top + BAR;
  // The stack doesn't inset these pages, so the artwork reaches the edges in landscape; beside a list the pane's edges are its own.
  const bleed = { left: gutter.compact + (embedded ? 0 : (side.paddingLeft ?? 0)), right: gutter.compact + (embedded ? 0 : (side.paddingRight ?? 0)) };
  return { embedded, scroll, bar, above: bar + (detail.paddingTop ?? gutter.compact), bleed, shown, onShown: () => setShown(true) };
}

/**
 * The scrolling page of a film or show. Its artwork runs up behind the status
 * bar and a see-through bar; as the page scrolls, a solid bar with the title
 * fades in under Back. It follows the finger, so it never starts or stops on its own.
 */
export function ArtworkPage({ page, title, art, children }: PropsWithChildren<{ page: Page; title: string; /** False without artwork: the bar is solid from the start. */ art: boolean }>) {
  const { colors, scheme } = useTheme();
  const { embedded, scroll, bar } = page;
  const barSpace = useTabBarSpace();
  const detail = useDetailScroll(embedded);
  const focused = useIsFocused();
  const { over, poster } = useHeroSize();
  const ref = useAnimatedRef<ScrollView>();
  useScrollOffset(ref, scroll);

  // The bar is solid by the time the poster reaches it. Halfway there, Back and the clock change colour.
  const from = over * 0.45;
  const [onArt, setOnArt] = useState(true);
  useAnimatedReaction(
    () => scroll.get() < (from + over) / 2,
    (now, before) => {
      if (before !== null && now !== before) scheduleOnRN(setOnArt, now);
    },
  );
  const light = art && page.shown && onArt;
  const solid = useAnimatedStyle(() => ({ opacity: art ? interpolate(scroll.get(), [from, over], [0, 1], Extrapolation.CLAMP) : 1 }));
  // The name comes in as the page's own goes under the bar.
  const name = useAnimatedStyle(() => {
    const p = interpolate(scroll.get(), [over + poster * 0.7, over + poster * 1.1], [0, 1], Extrapolation.CLAMP);
    return { opacity: p, transform: [{ translateY: 8 * (1 - p) }] };
  });

  return (
    <View style={{ flex: 1, backgroundColor: colors.bgCanvas }}>
      <Animated.ScrollView
        ref={ref}
        contentInsetAdjustmentBehavior={detail.contentInsetAdjustmentBehavior}
        scrollIndicatorInsets={{ top: bar }}
        contentContainerStyle={{ paddingLeft: page.bleed.left, paddingRight: page.bleed.right, paddingTop: page.above, gap: 16, paddingBottom: 40 + barSpace }}
      >
        {children}
      </Animated.ScrollView>
      {embedded ? null : (
        <>
          {/* iOS colours the arrow in its glass button itself. Don't force the bar dark for a white one: that draws a haze over the top of the artwork. */}
          <Stack.Screen options={{ headerTintColor: light ? onArtwork : colors.textPrimary }} />
          {light && focused && scheme === 'light' ? <StatusBar style="light" animated /> : null}
          {/* Under the system's Back button. The page's own heading is the one read out. */}
          <Animated.View testID="page-bar" style={[styles.bar, { height: bar + SOFT, backgroundImage: `linear-gradient(to bottom, ${colors.bgCanvas} ${(bar / (bar + SOFT)) * 100}%, ${colors.bgCanvas}00)` }, solid]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Animated.View style={[styles.name, name]}>
              <Text variant="heading" numberOfLines={1} maxFontSizeMultiplier={1.3}>
                {title}
              </Text>
            </Animated.View>
          </Animated.View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { position: 'absolute', top: 0, left: 0, right: 0, justifyContent: 'flex-end', paddingBottom: SOFT, pointerEvents: 'none' },
  // Clear of Back on both sides, so the name is centred.
  name: { height: BAR, paddingHorizontal: 72, alignItems: 'center', justifyContent: 'center' },
});
