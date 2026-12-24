import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { type ErrorBoundaryProps, Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useAssistant } from '@/assistant/use-assistant';
import { endpoint, SessionProvider, useSession } from '@/auth/session';
import { ErrorFallback } from '@/components/ErrorFallback';
import { useEndpointRefresh } from '@/net/use-endpoint-refresh';
import { useClockOptions } from '@/layout/light-clock';
import { useSideInsets } from '@/layout/root-header';
import { duration } from '@/lib/motion';
import { useEpisodeReminderSync } from '@/notifications/use-reminders';
import { useOutboxSync } from '@/offline/use-sync';
import { persister, persistMaxAge, queryClient } from '@/query/client';
import { useWindowClass } from '@/layout/window-class';
import { fonts, useTheme } from '@/theme';

void SplashScreen.preventAutoHideAsync();

// The last line of defence: a render error anywhere, providers included,
// shows the fallback instead of taking the app down. ErrorFallback needs no
// context, so it renders even when SessionProvider or the query client threw.
// The splash screen is hidden too, or a failure before sign-in resolved
// would leave it up for good.
export function ErrorBoundary(props: ErrorBoundaryProps) {
  useEffect(() => {
    SplashScreen.hide();
  }, []);
  return <ErrorFallback {...props} />;
}

// Each screen of the root stack (search, share, the log sheet, sign-in and
// so on) gets its own boundary, so a failing sheet keeps the app behind it.
// Nested layouts inherit this; the tab stacks set it again explicitly.
export const unstable_settings = {
  screenErrorBoundary: ErrorFallback,
};

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <SessionProvider>
          <PersistQueryClientProvider client={queryClient} persistOptions={{ persister, maxAge: persistMaxAge }}>
            <Root />
          </PersistQueryClientProvider>
        </SessionProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const FADE = { animation: 'fade' as const, animationDuration: duration.base };

function Root() {
  const session = useSession();
  const { scheme, colors } = useTheme();
  const ready = session.status !== 'loading';
  // The log sheet: a bottom sheet on phones, a side panel beside the content
  // on unfolded foldables and tablets (drawn by the log screen itself).
  const sidePanel = useWindowClass() !== 'compact';
  const side = useSideInsets();
  const clock = useClockOptions(scheme);
  useEndpointRefresh(endpoint);
  useOutboxSync(session.status === 'signedIn');
  useEpisodeReminderSync(session.status === 'signedIn');
  useAssistant(session.status === 'signedIn');

  useEffect(() => {
    // The window background shows while a foldable unfolds or a window
    // resizes; keep it the canvas colour instead of white.
    void SystemUI.setBackgroundColorAsync(colors.bgCanvas);
  }, [colors.bgCanvas]);
  useEffect(() => {
    if (ready) SplashScreen.hide();
  }, [ready]);

  if (!ready) return null;
  const signedIn = session.status === 'signedIn';
  return (
    <>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bgCanvas }, ...clock }}>
        <Stack.Protected guard={signedIn}>
          {/* Signing in and out cross-fades; nothing else replaces these two. */}
          <Stack.Screen name="(tabs)" options={FADE} />
          <Stack.Screen name="setup" options={{ ...FADE, gestureEnabled: false }} />
          {['search', 'share'].map((name) => (
            <Stack.Screen
              key={name}
              name={name}
              options={{
                headerShown: true,
                headerTitle: '',
                headerShadowVisible: false,
                headerBackButtonDisplayMode: 'minimal',
                headerStyle: { backgroundColor: colors.bgCanvas },
                headerTintColor: colors.textPrimary,
                headerTitleStyle: { fontFamily: fonts.display, color: colors.textPrimary },
                contentStyle: { backgroundColor: colors.bgCanvas, ...side },
              }}
            />
          ))}
          <Stack.Screen
            name="log"
            options={
              sidePanel
                ? { presentation: 'transparentModal', animation: 'fade', contentStyle: { backgroundColor: 'transparent' } }
                : {
                    presentation: 'formSheet',
                    sheetAllowedDetents: [0.75, 1],
                    sheetGrabberVisible: true,
                    sheetCornerRadius: 20,
                    contentStyle: { backgroundColor: colors.bgSurface },
                  }
            }
          />
          {[
            { name: 'film-filter', detents: [0.94] },
            { name: 'add-to-list', detents: [0.6, 1] },
            { name: 'list-form', detents: [0.6, 1] },
            { name: 'title-menu', detents: 'fitToContents' as const },
          ].map((s) => (
            <Stack.Screen
              key={s.name}
              name={s.name}
              options={{ presentation: 'formSheet', sheetAllowedDetents: s.detents, sheetGrabberVisible: true, sheetCornerRadius: 20, contentStyle: { backgroundColor: colors.bgSurface } }}
            />
          ))}
          <Stack.Screen name="scan-disc" options={{ presentation: 'fullScreenModal', contentStyle: { backgroundColor: colors.bgCanvas } }} />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="sign-in" options={FADE} />
        </Stack.Protected>
      </Stack>
    </>
  );
}
