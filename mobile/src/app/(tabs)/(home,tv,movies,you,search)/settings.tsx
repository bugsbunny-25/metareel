import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { SvgXml } from 'react-native-svg';

import { endpoint, setHomeURL, signOut, useSignedIn } from '@/auth/session';
import { normalizeHomeURL, URLError } from '@/auth/urls';
import { Button } from '@/components/Button';
import { CountryOrder } from '@/components/CountryOrder';
import { Field } from '@/components/Field';
import { Icon } from '@/components/Icon';
import { LoadError } from '@/components/LoadError';
import { DetailScreen, Panel } from '@/components/Screen';
import { PillFill } from '@/components/PillFill';
import { CurrencyPicker, DefaultCharts, MyServices, ScreenUnitPicker, StaleDays } from '@/components/PreferenceFields';
import { SessionList } from '@/components/SessionList';
import { Text } from '@/components/Text';
import { tmdbLogo } from '@/components/tmdb-logo';
import { Toggle } from '@/components/Toggle';
import { usePreferences, useServerVersion } from '@/data/queries';
import { appVersion, useAppUpdate } from '@/data/app-update';
import { type ArrivalsResult, setWatchlistArrivals } from '@/notifications/push';
import { setEpisodeReminders, useEpisodeReminders, useReminderStatus } from '@/notifications/reminders';
import { useOutbox } from '@/offline';
import { bounded } from '@/offline/settle';
import { errorHaptic } from '@/lib/haptics';
import { useEndpointState } from '@/net/endpoint';
import { useTheme } from '@/theme';
import { setThemePreference, type ThemePreference, useThemePreference } from '@/theme/preference';

export default function Settings() {
  const session = useSignedIn();
  const ep = useEndpointState(endpoint);
  const { colors } = useTheme();
  const [home, setHome] = useState(session.home ?? '');
  const [homeError, setHomeError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const queued = useOutbox().length;
  const update = useAppUpdate();
  const server = useServerVersion();

  async function saveHome() {
    setHomeError(null);
    try {
      await setHomeURL(normalizeHomeURL(home, session.server));
    } catch (e) {
      setHomeError(e instanceof URLError ? e.message : 'Check the address.');
    }
  }

  const homeStatus = !session.home
    ? 'Not set: everything goes to the server.'
    : ep.route === 'home'
      ? 'In use: this is your server, checked just now.'
      : ep.checkedAt
        ? 'Not reachable or not your server: using the server address.'
        : 'Checking…';

  return (
    <DetailScreen title="Settings">
      <Panel title="Account">
        <Row label="Signed in as" value={session.user.username} />
        <Row label="Server" value={session.server} />
        <Row label="Session ends" value={new Date(session.expiresAt).toLocaleDateString()} />
      </Panel>

      <Panel title="Home network">
        <Field
          label="Home address (optional)"
          placeholder="http://homelab.local:5080"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          value={home}
          onChangeText={setHome}
          onSubmitEditing={saveHome}
        />
        <Text variant="muted">{homeStatus}</Text>
        {homeError ? <Text style={{ color: colors.deltaDown }}>{homeError}</Text> : null}
        <Button kind="quiet" title="Save" onPress={saveHome} />
      </Panel>

      <Panel title="Default charts">
        <DefaultCharts />
      </Panel>

      <Panel title="Services you pay for">
        <MyServices />
      </Panel>

      <Panel title="Country order">
        <CountryOrder />
      </Panel>

      <Panel title="Currency">
        <CurrencyPicker />
      </Panel>

      <Panel title="Screen sizes">
        <ScreenUnitPicker />
      </Panel>

      <Panel title="Haven’t watched in a while">
        <StaleDays />
      </Panel>

      <Panel title="Cinema subscriptions">
        <Button kind="quiet" title="Break-even and savings" onPress={() => router.push('/subscriptions')} />
      </Panel>

      <Panel title="Appearance">
        <ThemePicker />
      </Panel>

      <Panel title="Notifications">
        <EpisodeReminders />
        <WatchlistArrivals />
      </Panel>

      <Panel title="Where you're signed in">
        <SessionList />
      </Panel>

      <Panel title="About">
        <Row label="App version" value={`${appVersion()}${process.env.EXPO_OS === 'android' ? ' (APK)' : ''}`} />
        <Row
          label="Server version"
          value={
            server.data
              ? `${server.data.version}${server.data.revision ? ` (${server.data.revision.slice(0, 7)})` : ''}`
              : server.isError
                ? 'Unknown'
                : 'Checking…'
          }
        />
        {update.data ? (
          <>
            <Text style={{ color: colors.deltaDebut }}>Version {update.data.version} is available.</Text>
            <Button kind="quiet" title="Download the APK" onPress={() => void Linking.openURL(update.data!.url)} />
          </>
        ) : null}
        <Pressable onPress={() => router.push('/licenses')} accessibilityRole="button" style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}>
          <Text style={{ flex: 1 }}>Open source licenses</Text>
          <Icon name="chevron" size={16} color={colors.textMuted} />
        </Pressable>
      </Panel>

      {queued ? (
        <Text variant="muted">
          {queued} change{queued === 1 ? '' : 's'} not yet synced stay on this phone after signing out and go out when this account signs in again.
        </Text>
      ) : null}
      <Button
        kind="quiet"
        title="Sign out"
        busy={signingOut}
        onPress={async () => {
          setSigningOut(true);
          await signOut();
        }}
      />

      {/* Required by TMDB's API terms for apps using its data, directly or through a server. */}
      <View style={styles.tmdb} accessible accessibilityLabel="This product uses the TMDB API but is not endorsed or certified by TMDB.">
        <SvgXml xml={tmdbLogo} width={48} height={21} />
        <Text variant="caption" style={{ textAlign: 'center' }}>
          This product uses the TMDB API but is not endorsed or certified by TMDB.
        </Text>
      </View>
    </DetailScreen>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text variant="muted" style={{ flexShrink: 0 }}>
        {label}
      </Text>
      <Text style={{ flex: 1, textAlign: 'right' }} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

function EpisodeReminders() {
  const on = useEpisodeReminders();
  const scheduled = useReminderStatus();
  // Where you put the switch, until it is known to have worked: it moves at once, and back if not.
  const [want, setWant] = useState<boolean | null>(null);
  const [blocked, setBlocked] = useState(false);
  return (
    <>
      <View style={styles.row}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text>New episodes</Text>
          <Text variant="muted">At 6 pm on the day a new episode of a show you follow airs. Scheduled on this phone.</Text>
        </View>
        <Toggle
          value={want ?? on}
          disabled={want !== null}
          label="New episode reminders"
          onValueChange={async (v) => {
            setWant(v);
            setBlocked((await setEpisodeReminders(v)) === 'blocked');
            setWant(null);
          }}
        />
      </View>
      {on ? (
        <Text variant="muted">
          {scheduled.next
            ? `Next: ${scheduled.next.title}, ${scheduled.next.at.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}${scheduled.count > 1 ? ` · ${scheduled.count} scheduled` : ''}`
            : scheduled.count
              ? `${scheduled.count} scheduled`
              : 'Nothing airing in the next two weeks.'}
        </Text>
      ) : null}
      {blocked ? (
        <>
          <Text variant="muted">Notifications are off for metareel. Allow them in the system settings, then turn this on.</Text>
          <Button kind="quiet" title="Open settings" onPress={() => void Linking.openSettings()} />
        </>
      ) : null}
    </>
  );
}

const ARRIVAL_NOTES: Partial<Record<ArrivalsResult, string>> = {
  denied: 'metareel needs permission to send notifications.',
  unavailable: "This build can't receive push notifications (it needs the EAS project and push setup).",
  'server-off': 'Saved, but your server has push notifications off (PUSH_ENABLED).',
};

function WatchlistArrivals() {
  const { colors } = useTheme();
  const prefs = usePreferences();
  const on = prefs.data?.notify_watchlist_arrivals === true;
  const country = prefs.data?.country;
  const [want, setWant] = useState<boolean | null>(null);
  // 'failed': the change didn't reach the server (or the device couldn't register).
  const [result, setResult] = useState<ArrivalsResult | 'failed' | null>(null);
  return (
    <>
      <View style={styles.row}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text>Watchlist arrivals</Text>
          <Text variant="muted">
            When a title on your watchlist starts streaming on one of your services{country ? ` in ${country}` : ''}. Sent by your server, once per title.
          </Text>
        </View>
        <Toggle
          value={want ?? on}
          disabled={want !== null || !prefs.data}
          label="Watchlist arrival notifications"
          onValueChange={async (v) => {
            setWant(v);
            setResult(null);
            let r: ArrivalsResult | 'failed';
            try {
              r = await setWatchlistArrivals(v);
            } catch {
              r = 'failed';
              errorHaptic();
            }
            // The saved preference reaches the screen a task later.
            await bounded(Promise.resolve());
            setResult(r);
            setWant(null);
          }}
        />
      </View>
      {on && !country ? <Text variant="muted">Pick your country under Default charts so the server knows where you watch.</Text> : null}
      {result && result !== 'failed' && ARRIVAL_NOTES[result] ? <Text variant="muted">{ARRIVAL_NOTES[result]}</Text> : null}
      {result === 'failed' ? <Text style={{ color: colors.deltaDown }} accessibilityLiveRegion="polite">! Couldn&apos;t change this. It needs a connection to your server.</Text> : null}
      {!prefs.data && (prefs.isError || prefs.fetchStatus === 'paused') ? (
        <LoadError message="Couldn't load your notification settings." busy={prefs.isFetching} onRetry={() => prefs.refetch()} />
      ) : null}
      {result === 'blocked' ? (
        <>
          <Text variant="muted">Notifications are off for metareel. Allow them in the system settings, then turn this on.</Text>
          <Button kind="quiet" title="Open settings" onPress={() => void Linking.openSettings()} />
        </>
      ) : null}
    </>
  );
}

function ThemePicker() {
  const pref = useThemePreference();
  const { colors } = useTheme();
  const options: { value: ThemePreference; label: string }[] = [
    { value: 'system', label: 'System' },
    { value: 'dark', label: 'Dark' },
    { value: 'light', label: 'Light' },
  ];
  return (
    <View style={[styles.segment, { backgroundColor: colors.bgElevated }]} accessibilityRole="radiogroup">
      {options.map((o) => {
        const on = pref === o.value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            onPress={() => setThemePreference(o.value)}
            style={styles.segmentItem}
          >
            <PillFill on={on} color={colors.accentPrimary} radius={17} />
            <Text variant="label" style={{ color: on ? colors.accentOn : colors.textPrimary }}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 12, alignItems: 'center', minHeight: 28 },
  tmdb: { alignItems: 'center', gap: 6, paddingTop: 16, paddingBottom: 8 },
  segment: { flexDirection: 'row', borderRadius: 20, borderCurve: 'continuous', padding: 3 },
  segmentItem: { flex: 1, minHeight: 36, borderRadius: 17, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
});
