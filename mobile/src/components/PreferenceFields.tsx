import { useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';

import { Chip } from '@/components/Chip';
import { LoadError } from '@/components/LoadError';
import { ServiceLogo } from '@/components/ServiceLogo';
import { Text } from '@/components/Text';
import { updatePreferences } from '@/data/preferences';
import { usePreferences, useRotation } from '@/data/queries';
import { hasOwnScope, providerName, setScope, useChartReference } from '@/data/scope';
import { currencyFor } from '@/lib/format';
import { queryClient } from '@/query/client';
import { useTheme } from '@/theme';

// The web's Settings list; a saved code outside it is shown too.
export const CURRENCIES = ['USD', 'GBP', 'EUR', 'INR', 'CAD', 'AUD', 'JPY', 'KRW', 'BRL', 'MXN', 'CHF', 'SEK', 'SGD', 'AED'];

/**
 * Saves a preferences patch at once (like Country order), one change at a
 * time, and keeps the error of the last one that failed.
 */
function useSave() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (patch: Record<string, unknown>) => {
    if (busy) return null;
    setBusy(true);
    setError(null);
    // No finally: the React Compiler skips a function with one.
    try {
      const saved = await updatePreferences(patch);
      setBusy(false);
      return saved;
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error && e.message ? `Couldn't save: ${e.message}` : "Couldn't save. It needs a connection to your server.");
      return null;
    }
  };
  return { busy, error, save };
}

function Status({ busy, error }: { busy: boolean; error: string | null }) {
  const { colors } = useTheme();
  if (busy) return <ActivityIndicator color={colors.textMuted} style={{ alignSelf: 'flex-start' }} />;
  return error ? <Text style={{ color: colors.deltaDown }}>{error}</Text> : null;
}

/**
 * Default charts (the web's Settings): the country and service a new device
 * opens on; watchlist arrival notifications follow the country too. A phone
 * that picked its own charts is switched to the new default as well.
 */
export function DefaultCharts() {
  const prefs = usePreferences();
  const ref = useChartReference();
  const { busy, error, save } = useSave();
  if (!prefs.data || !ref.data) {
    return prefs.isError || ref.isError ? (
      <LoadError message="Couldn't load your preferences." busy={prefs.isFetching || ref.isFetching} onRetry={() => void Promise.all([prefs.refetch(), ref.refetch()])} />
    ) : (
      <ActivityIndicator />
    );
  }
  const { providers, countries } = ref.data;
  const country = prefs.data.country ?? '';
  const provider = prefs.data.provider ?? '';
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
          <Chip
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
            <Chip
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
      <Status busy={busy} error={error} />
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
  const { busy, error, save } = useSave();
  if (!prefs.data) return prefs.isError ? null : <ActivityIndicator />;
  if (!country) return <Text variant="muted">Pick your country above to choose the services you pay for.</Text>;
  const mine = new Set(prefs.data.services ?? []);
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
      {rotation.isPending ? <ActivityIndicator /> : null}
      {rotation.isError ? (
        <LoadError message="Couldn't load the services." busy={rotation.isFetching} onRetry={() => rotation.refetch()} />
      ) : null}
      {rotation.data && !services.length ? <Text variant="muted">No streaming services known in {country} yet.</Text> : null}
      <View style={styles.wrap}>
        {services.map((s) => (
          <Chip
            key={s.provider_id}
            label={s.provider_name ?? String(s.provider_id)}
            selected={mine.has(s.provider_id!)}
            onPress={() => void toggle(s.provider_id!)}
            leading={s.logo_path ? <ServiceLogo path={s.logo_path} /> : undefined}
          />
        ))}
      </View>
      <Status busy={busy} error={error} />
    </View>
  );
}

/** The currency tickets and rentals are prefilled in; Automatic follows your country. */
export function CurrencyPicker() {
  const prefs = usePreferences();
  const { busy, error, save } = useSave();
  if (!prefs.data) return prefs.isError ? null : <ActivityIndicator />;
  const current = prefs.data.currency ?? '';
  const list = current && !CURRENCIES.includes(current) ? [current, ...CURRENCIES] : CURRENCIES;
  return (
    <View style={{ gap: 8 }}>
      <Text variant="muted">Prefilled when you log tickets and rentals.</Text>
      <View style={styles.wrap}>
        <Chip
          label={`Automatic (${currencyFor(prefs.data.country)})`}
          selected={!current}
          onPress={() => (current ? void save({ currency: null }) : undefined)}
        />
        {list.map((c) => (
          <Chip key={c} label={c} selected={c === current} onPress={() => (c === current ? undefined : void save({ currency: c }))} />
        ))}
      </View>
      <Status busy={busy} error={error} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
