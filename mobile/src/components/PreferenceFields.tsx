import { useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';

import { refreshAssistant } from '@/assistant/sync';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Field } from '@/components/Field';
import { LoadError } from '@/components/LoadError';
import { ServiceLogo } from '@/components/ServiceLogo';
import { Text } from '@/components/Text';
import { Toggle } from '@/components/Toggle';
import { updatePreferences } from '@/data/preferences';
import { usePreferences, useRotation } from '@/data/queries';
import { hasOwnScope, providerName, setScope, useChartReference } from '@/data/scope';
import { hidesFrom, type SpoilerPrefs } from '@/data/spoilers';
import { announce } from '@/lib/announce';
import { currencyFor } from '@/lib/format';
import { errorHaptic } from '@/lib/haptics';
import { bounded } from '@/offline/settle';
import { syncEpisodeReminders } from '@/notifications/reminders';
import { queryClient } from '@/query/client';
import { useTheme } from '@/theme';
import { refreshWidgets } from '@/widgets/sync';

type Preferences = NonNullable<ReturnType<typeof usePreferences>['data']>;

// The web's Settings list; a saved code outside it is shown too.
export const CURRENCIES = ['USD', 'GBP', 'EUR', 'INR', 'CAD', 'AUD', 'JPY', 'KRW', 'BRL', 'MXN', 'CHF', 'SEK', 'SGD', 'AED'];

/**
 * Saves a preferences patch at once (like Country order), one change at a
 * time. `value` is the preferences with the change already in, so the choice
 * moves under your finger; if the save fails it moves back and `error` says why.
 */
function useSave(prefs: Preferences | undefined) {
  const [pending, setPending] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = async (patch: Record<string, unknown>) => {
    if (pending) return null;
    setPending(patch);
    setError(null);
    // No finally: the React Compiler skips a function with one.
    try {
      const saved = await updatePreferences(patch);
      // The screen gets the saved preferences a task later: no step back in between.
      await bounded(Promise.resolve());
      setPending(null);
      return saved;
    } catch (e) {
      setPending(null);
      const why = e instanceof Error && e.message ? `Couldn't save: ${e.message}` : "Couldn't save. It needs a connection to your server.";
      setError(why);
      errorHaptic();
      announce(why);
      return null;
    }
  };
  const value: Preferences = { ...prefs, ...(pending as Preferences | null) };
  return { value, busy: !!pending, error, save };
}

/** Why a save failed. While one is on its way the chips dim: a spinner line here would push the cards below. */
function SaveError({ error }: { error: string | null }) {
  const { colors } = useTheme();
  return error ? <Text style={{ color: colors.deltaDown }}>! {error}</Text> : null;
}

/**
 * Default charts (the web's Settings): the country and service a new device
 * opens on; watchlist arrival notifications follow the country too. A phone
 * that picked its own charts is switched to the new default as well.
 */
/** A query that has no data and won't get it without help: it failed, or it is paused offline. */
const stuck = (q: { isError: boolean; fetchStatus: string }) => q.isError || q.fetchStatus === 'paused';

export function DefaultCharts() {
  const prefs = usePreferences();
  const ref = useChartReference();
  const { value, busy, error, save } = useSave(prefs.data);
  if (!prefs.data || !ref.data) {
    return stuck(prefs) || stuck(ref) ? (
      <LoadError message="Couldn't load your preferences." busy={prefs.isFetching || ref.isFetching} onRetry={() => void Promise.all([prefs.refetch(), ref.refetch()])} />
    ) : (
      <ActivityIndicator />
    );
  }
  const { providers, countries } = ref.data;
  const country = value.country ?? '';
  const provider = value.provider ?? '';
  const services = providers.filter((p) => p.slug && p.countries?.includes(country));
  const pick = async (next: { country: string; provider: string }) => {
    const saved = await save(next);
    if (saved && hasOwnScope()) setScope(next);
  };
  return (
    <View style={{ gap: 8 }}>
      <Text variant="muted">What a new device opens on. Saving also switches this phone.</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {countries.map((c) => (
          <Chip disabled={busy}
            key={c.code}
            label={c.name ?? c.code!}
            selected={c.code === country}
            onPress={() => {
              if (c.code === country) return;
              // Keep the service if it charts there, else take the first that does.
              const keep = providers.find((p) => p.slug === provider)?.countries?.includes(c.code!);
              void pick({ country: c.code!, provider: keep ? provider : (providers.find((p) => p.countries?.includes(c.code!))?.slug ?? provider) });
            }}
          />
        ))}
      </ScrollView>
      {country ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {services.map((p) => (
            <Chip disabled={busy}
              key={p.slug}
              label={providerName(p.slug!)}
              selected={p.slug === provider}
              onPress={() => (p.slug === provider ? undefined : void pick({ country, provider: p.slug! }))}
              leading={p.logo_path ? <ServiceLogo path={p.logo_path} /> : undefined}
            />
          ))}
        </ScrollView>
      ) : (
        <Text variant="muted">No country set yet: pick one.</Text>
      )}
      <SaveError error={error} />
    </View>
  );
}

/**
 * The services you pay for (the web's Discover → Which services to pay for):
 * TMDB provider IDs, so the watchlist's "On my services" and arrival
 * notifications know what you can already watch.
 */
export function MyServices() {
  const prefs = usePreferences();
  const country = prefs.data?.country;
  const rotation = useRotation(country);
  const { value, busy, error, save } = useSave(prefs.data);
  if (!prefs.data) return stuck(prefs) ? null : <ActivityIndicator />; // DefaultCharts offers the retry
  if (!country) return <Text variant="muted">Pick your country above to choose the services you pay for.</Text>;
  const mine = new Set(value.services ?? []);
  const services = (rotation.data?.services ?? []).filter((s) => s.provider_id != null);
  const toggle = async (id: number) => {
    const next = mine.has(id) ? [...mine].filter((x) => x !== id) : [...mine, id];
    if (await save({ services: next })) void queryClient.invalidateQueries({ queryKey: ['watchlist-insights'] });
  };
  return (
    <View style={{ gap: 8 }}>
      <Text variant="muted">
        {mine.size
          ? 'Your watchlist’s "On my services" and arrival notifications use these.'
          : 'Pick the ones you pay for, so your watchlist can show what you can already watch.'}
      </Text>
      {rotation.isPending && !stuck(rotation) ? <ActivityIndicator /> : null}
      {!rotation.data && stuck(rotation) ? (
        <LoadError message="Couldn't load the services." busy={rotation.isFetching} onRetry={() => rotation.refetch()} />
      ) : null}
      {rotation.data && !services.length ? <Text variant="muted">No streaming services known in {country} yet.</Text> : null}
      <View style={styles.wrap}>
        {services.map((s) => (
          <Chip disabled={busy}
            key={s.provider_id}
            label={s.provider_name ?? String(s.provider_id)}
            selected={mine.has(s.provider_id!)}
            onPress={() => void toggle(s.provider_id!)}
            leading={s.logo_path ? <ServiceLogo path={s.logo_path} /> : undefined}
          />
        ))}
      </View>
      <SaveError error={error} />
    </View>
  );
}

/** The currency tickets and rentals are prefilled in; Automatic follows your country. */
export function CurrencyPicker() {
  const prefs = usePreferences();
  const { value, busy, error, save } = useSave(prefs.data);
  if (!prefs.data) return stuck(prefs) ? null : <ActivityIndicator />; // DefaultCharts offers the retry
  const current = value.currency ?? '';
  const list = current && !CURRENCIES.includes(current) ? [current, ...CURRENCIES] : CURRENCIES;
  return (
    <View style={{ gap: 8 }}>
      <Text variant="muted">Prefilled when you log tickets and rentals.</Text>
      <View style={styles.wrap}>
        <Chip disabled={busy}
          label={`Automatic (${currencyFor(prefs.data.country)})`}
          selected={!current}
          onPress={() => (current ? void save({ currency: null }) : undefined)}
        />
        {list.map((c) => (
          <Chip disabled={busy} key={c} label={c} selected={c === current} onPress={() => (c === current ? undefined : void save({ currency: c }))} />
        ))}
      </View>
      <SaveError error={error} />
    </View>
  );
}

/** The unit screen sizes are entered in when logging a watch (the web's Screen sizes). */
export function ScreenUnitPicker() {
  const prefs = usePreferences();
  const { value, busy, error, save } = useSave(prefs.data);
  if (!prefs.data) return stuck(prefs) ? null : <ActivityIndicator />; // DefaultCharts offers the retry
  const unit = value.screen_unit ?? 'm';
  const units = [
    { value: 'm', label: 'Metres' },
    { value: 'ft', label: 'Feet' },
  ] as const;
  return (
    <View style={{ gap: 8 }}>
      <Text variant="muted">The unit you measure screens in.</Text>
      <View style={styles.wrap}>
        {units.map((u) => (
          <Chip disabled={busy} key={u.value} label={u.label} selected={unit === u.value} onPress={() => (unit === u.value ? undefined : void save({ screen_unit: u.value }))} />
        ))}
      </View>
      <SaveError error={error} />
    </View>
  );
}

const SPOILERS = [
  ['hide_spoilers', 'Hide pictures and descriptions', 'Guest stars too'],
  ['hide_episode_names', 'Hide episode names', 'Shows “Episode 4” instead'],
] as const;

/** The two spoiler switches (data/spoilers.ts has the rule), kept with the account. `only`: just that one (setup). */
export function SpoilerSwitches({ only, setup }: { only?: (typeof SPOILERS)[number][0]; setup?: boolean }) {
  const prefs = usePreferences();
  const { value, busy, error, save } = useSave(prefs.data);
  if (!prefs.data) return stuck(prefs) ? <LoadError message="Couldn't load your spoiler settings." busy={prefs.isFetching} onRetry={() => prefs.refetch()} /> : <ActivityIndicator />;
  const hides = hidesFrom(value as SpoilerPrefs);
  return (
    <View style={{ gap: 12 }}>
      {SPOILERS.filter(([key]) => !only || key === only).map(([key, label, hint]) => (
        <View key={key} style={styles.switch}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text>{setup ? 'Hide spoilers' : label}</Text>
            <Text variant="muted">{setup ? 'Pictures and descriptions of episodes you haven’t watched' : hint}</Text>
          </View>
          <Toggle
            value={key === 'hide_spoilers' ? hides.details : hides.names}
            disabled={busy}
            label={label}
            onValueChange={async (on) => {
              if (!(await save({ [key]: on })) || key !== 'hide_episode_names') return;
              // These have episode names already written into them.
              void syncEpisodeReminders({ force: true });
              void refreshWidgets({ force: true });
              void refreshAssistant({ force: true });
            }}
          />
        </View>
      ))}
      <SaveError error={error} />
    </View>
  );
}

export const STALE_DAYS_DEFAULT = 30;
export const STALE_DAYS_MIN = 7;
export const STALE_DAYS_MAX = 365;

/** Whole days from 7 to 365, or null. */
export function parseStaleDays(text: string): number | null {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= STALE_DAYS_MIN && n <= STALE_DAYS_MAX ? n : null;
}

/**
 * "Haven't watched in a while" (the web's Settings): how long a show can sit
 * untouched before it leaves Continue watching, and how long a new series or
 * season stays in New episodes.
 */
export function StaleDays() {
  const prefs = usePreferences();
  if (!prefs.data) return stuck(prefs) ? null : <ActivityIndicator />; // DefaultCharts offers the retry
  const saved = prefs.data.stale_days ?? STALE_DAYS_DEFAULT;
  // Keyed by the saved value, so a save from another device resets the draft.
  return <StaleDaysForm key={saved} saved={saved} />;
}

function StaleDaysForm({ saved }: { saved: number }) {
  const [draft, setDraft] = useState(String(saved));
  const [invalid, setInvalid] = useState(false);
  const { busy, error, save } = useSave(undefined);
  const { colors } = useTheme();
  const submit = async () => {
    const days = parseStaleDays(draft);
    setInvalid(days == null);
    if (days == null || days === saved) return;
    if (await save({ stale_days: days })) {
      // Both group shows by how long they've sat untouched.
      void queryClient.invalidateQueries({ queryKey: ['shows'] });
      void queryClient.invalidateQueries({ queryKey: ['stats', 'detailed'] });
    }
  };
  return (
    <View style={{ gap: 8 }}>
      <Text variant="muted">
        How long a show can sit untouched before it moves out of Continue watching, and how long a new show or season stays in New episodes.
      </Text>
      <Field
        label="Days"
        keyboardType="number-pad"
        returnKeyType="done"
        maxLength={3}
        value={draft}
        onChangeText={(t) => {
          setDraft(t);
          setInvalid(false);
        }}
        onSubmitEditing={() => void submit()}
        accessibilityLabel="Haven't watched in a while, in days"
      />
      {invalid ? <Text style={{ color: colors.deltaDown }}>Pick between 7 and 365 days.</Text> : null}
      <Button kind="quiet" title="Save" onPress={() => void submit()} disabled={busy} />
      <SaveError error={error} />
    </View>
  );
}

const styles = StyleSheet.create({
  switch: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
