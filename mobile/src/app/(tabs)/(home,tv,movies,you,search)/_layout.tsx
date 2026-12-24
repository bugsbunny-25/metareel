import { Stack } from 'expo-router';

import { ErrorFallback } from '@/components/ErrorFallback';
import { PosterBoundary } from '@/layout/PosterTransition';
import { nativeRootHeader, useSideInsets } from '@/layout/root-header';
import { fonts, useTheme } from '@/theme';

// Each tab is its own stack, so a title, show or watch opened from a tab
// keeps the tab bar (or rail) on screen and Back returns within the tab.
// The detail screens are shared routes, one copy per tab group; anchor is
// each group's root screen.
//
// screenErrorBoundary catches a screen that throws inside the stack, so its
// header (and Back) stay; ErrorBoundary catches the stack itself. Either
// way the tab bar and the other tabs keep working.
export const unstable_settings = {
  screenErrorBoundary: ErrorFallback,
  anchor: 'index',
  tv: { anchor: 'tv' },
  movies: { anchor: 'movies' },
  you: { anchor: 'you' },
  search: { anchor: 'find' },
};

export { ErrorFallback as ErrorBoundary };

const ROOT_TITLES: Record<string, string> = {
  index: 'Tonight',
  tv: 'TV',
  movies: 'Movies',
  you: 'You',
  find: 'Discover',
};

// Roots with tabs pinned under a standard (opaque) bar: TV and Movies' To
// watch / Upcoming, You's You / Diary / Collection.
const PINNED = new Set(['tv', 'movies', 'you']);

// Film and show pages: their artwork runs up behind the bar, and the page
// draws the solid bar that fades in as it scrolls (screens/artwork-page).
const ON_ARTWORK = new Set(['title/[kind]/[id]', 'show/[id]']);

export default function TabStack() {
  const { colors } = useTheme();
  const side = useSideInsets();
  return (
    <Stack
      screenLayout={({ children }) => <PosterBoundary>{children}</PosterBoundary>}
      screenOptions={({ route }) => {
        const root = ROOT_TITLES[route.name];
        // On iOS a root's title and actions live in the system bar with a
        // large title (see layout/root-header); Android roots draw their own.
        // TV and Movies pin a To watch / Upcoming switch under a standard
        // (opaque) bar, so their lists start below it.
        if (root && nativeRootHeader && PINNED.has(route.name)) {
          return {
            headerShown: true,
            title: root,
            headerLargeTitleEnabled: false,
            headerTransparent: false,
            headerShadowVisible: false,
            headerStyle: { backgroundColor: colors.bgCanvas },
            headerTintColor: colors.textPrimary,
            headerTitleStyle: { fontFamily: fonts.display, color: colors.textPrimary },
            contentStyle: { backgroundColor: colors.bgCanvas },
          };
        }
        if (root && nativeRootHeader) {
          return {
            headerShown: true,
            title: root,
            headerLargeTitleEnabled: true,
            headerTransparent: true,
            headerShadowVisible: false,
            headerLargeTitleShadowVisible: false,
            headerTintColor: colors.textPrimary,
            headerTitleStyle: {
              fontFamily: fonts.display,
              color: colors.textPrimary,
            },
            headerLargeTitleStyle: {
              fontFamily: fonts.display,
              color: colors.textPrimary,
            },
            contentStyle: { backgroundColor: colors.bgCanvas },
          };
        }
        return {
          headerShown: !root,
          headerTitle: '',
          headerShadowVisible: false,
          headerBackButtonDisplayMode: 'minimal',
          headerStyle: { backgroundColor: colors.bgCanvas },
          headerTintColor: colors.textPrimary,
          headerTitleStyle: {
            fontFamily: fonts.display,
            color: colors.textPrimary,
          },
          contentStyle: { backgroundColor: colors.bgCanvas, ...side },
          ...(ON_ARTWORK.has(route.name) && {
            contentStyle: { backgroundColor: colors.bgCanvas }, // the page insets its own sides
            headerTransparent: true,
            headerStyle: { backgroundColor: 'transparent' },
            scrollEdgeEffects: { top: 'hidden' as const },
          }),
        };
      }}
    />
  );
}
