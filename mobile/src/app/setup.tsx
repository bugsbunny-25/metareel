import { router } from 'expo-router';
import { useEffect, useEffectEvent, useState } from 'react';
import { ActivityIndicator, BackHandler, Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { currentAccount } from '@/auth/session';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { DrawnCheck } from '@/components/Drawn';
import { EpisodeReminders } from '@/components/EpisodeReminders';
import { Icon } from '@/components/Icon';
import { LoadError } from '@/components/LoadError';
import { PickRow } from '@/components/PickRow';
import { Poster } from '@/components/Poster';
import { PosterImage } from '@/components/PosterImage';
import { SpoilerSwitches } from '@/components/PreferenceFields';
import { Panel } from '@/components/Screen';
import { ServiceLogo } from '@/components/ServiceLogo';
import { Skeleton } from '@/components/Skeleton';
import { Text } from '@/components/Text';
import { useCountryCharts } from '@/data/discover-queries';
import { updatePreferences } from '@/data/preferences';
import { usePreferences, useRotation, useShow, useTitleSearch, useTrending } from '@/data/queries';
import { hasOwnScope, setScope, useChartReference, useScope } from '@/data/scope';
import { airedOf, deviceRegion, guessCountry, nameSome, type Picked, popularOn, savedSetup, saveSetup, setSetupFinished, type Step, stepsFor } from '@/data/setup';
import { useTitleStates } from '@/data/use-title-state';
import { posterGrid } from '@/layout/grid';
import { announce } from '@/lib/announce';
import { deviceTimeZone, episodeCode, tmdbKind } from '@/lib/format';
import { errorHaptic, tickHaptic } from '@/lib/haptics';
import { duration, easeOut, useReduceMotion } from '@/lib/motion';
import { useToday } from '@/lib/today';
import { enqueue } from '@/offline';
import { episodeOp } from '@/offline/writes';
import { queryClient } from '@/query/client';
import { onArtwork, useTheme } from '@/theme';

type Far = { how: 'none' | 'part' | 'all'; upTo?: string; saved?: boolean };
const HEADS: Record<Step, string> = { where: 'Where do you watch?', titles: 'What are you watching?', far: 'How far are you?', last: 'Two last things' };
const FEW_SERVICES = 8;
const MAX_WIDTH = 640;
// Outside the component: the React Compiler can't compile this Math.max inside it.
const placeIn = (steps: Step[], step: Step) => Math.max(0, steps.indexOf(step));

/**
 * First-run setup (docs/design/app-spec.html): where you watch, what you're watching, how far you are,
 * spoilers and reminders. Each step can be skipped, saves as you leave it, and goes on where you were
 * if the app closes. Ends on Tonight.
 */
export default function Setup() {
  const { colors, gutter } = useTheme();
  const insets = useSafeAreaInsets();
  const [saved] = useState(savedSetup);
  const [picked, setPicked] = useState<Picked[]>(saved?.picked ?? []);
  const [step, setStep] = useState<Step>(saved?.step ?? 'where');
  const [far, setFar] = useState<Record<string, Far>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const steps = stepsFor(picked);
  const at = placeIn(steps, step);

  const prefs = usePreferences();
  const ref = useChartReference();
  const scope = useScope({ country: prefs.data?.country, provider: prefs.data?.provider });
  // What you chose here, until it's saved.
  const [ownCountry, setCountry] = useState<string | null>(null);
  const [ownServices, setServices] = useState<number[] | null>(null);
  const countries = ref.data?.countries ?? [];
  const ready = !!prefs.data && !!ref.data;
  const country = ownCountry ?? (ready ? guessCountry(prefs.data?.country, deviceRegion(), countries.map((c) => c.code ?? ''), scope.country) : '');
  const services = ownServices ?? prefs.data?.services ?? [];
  const rotation = useRotation(country || undefined);
  const offered = (rotation.data?.services ?? []).filter((s) => s.provider_id != null);
  const mine = offered.filter((s) => services.includes(s.provider_id!));
  const stateOf = useTitleStates();

  const goTo = (to: Step, titles = picked) => {
    saveSetup({ step: to, picked: titles, again: saved?.again });
    setStep(to);
    announce(HEADS[to]);
  };
  const back = () => {
    if (at === 0 || busy) return false;
    setError('');
    goTo(steps[at - 1]);
    return true;
  };
  // Android's Back goes a step back; from the first one it leaves, and setup is under Settings.
  const onBack = useEffectEvent(back);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => onBack());
    return () => sub.remove();
  }, []);

  const pick = (t: Picked) => {
    const on = picked.some((p) => p.kind === t.kind && p.id === t.id);
    const next = on ? picked.filter((p) => !(p.kind === t.kind && p.id === t.id)) : [...picked, t];
    setPicked(next);
    saveSetup({ step, picked: next, again: saved?.again });
    tickHaptic();
  };

  /** Leaving a step saves it. Titles and episodes go through the queue; country and services need the server. */
  const save = async (from: Step) => {
    if (from === 'where') {
      const provider = mine.find((s) => s.chart_provider)?.chart_provider;
      await updatePreferences({ country, services, ...(provider ? { provider } : {}) });
      if (hasOwnScope()) setScope({ country, ...(provider ? { provider } : {}) });
      void queryClient.invalidateQueries({ queryKey: ['watchlist-insights'] });
    } else if (from === 'titles') {
      for (const p of picked) {
        const s = stateOf(p.kind, p.id);
        if (s.onWatchlist || s.started || s.watched) continue;
        enqueue({ kind: 'watchlist', method: 'PUT', path: `/api/v1/me/watchlist/${p.kind}/${p.id}`, body: {}, label: `Add ${p.title} to the watchlist`, meta: { kind: p.kind, id: p.id, on: true } });
      }
    } else if (from === 'far') {
      for (const p of picked) {
        const f = far[p.id];
        if (p.kind !== 'tv' || !f?.upTo || f.saved || f.how === 'none') continue;
        const [season, episode] = f.upTo.split(':').map(Number);
        enqueue(episodeOp({ show: p.id, title: p.title, season, episode, scope: 'up_to', endedAt: new Date().toISOString(), tz: deviceTimeZone() }));
        setFar((all) => ({ ...all, [p.id]: { ...f, saved: true } }));
      }
    }
  };

  const next = async (skip: boolean) => {
    if (busy) return;
    const account = currentAccount();
    setBusy(true);
    setError('');
    const titles = skip && step === 'titles' ? [] : picked;
    if (titles !== picked) setPicked(titles);
    const to = stepsFor(titles)[stepsFor(titles).indexOf(step) + 1];
    try {
      if (!skip) await save(step);
      if (!to) await updatePreferences({ setup_done: true });
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error && e.message ? `That wasn’t saved. ${e.message}` : 'That wasn’t saved. It needs a connection to your server.');
      errorHaptic();
      return;
    }
    // Signed out, or someone else signed in, while it was saving.
    if (currentAccount() !== account) return;
    setBusy(false);
    if (to) return goTo(to, titles);
    saveSetup(null);
    setSetupFinished(true);
    // Back to where it was opened, then Tonight: from Settings that is another page.
    router.back();
    router.navigate('/');
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bgCanvas, paddingTop: insets.top + 12, paddingLeft: insets.left, paddingRight: insets.right }}>
      <View style={[styles.column, { paddingHorizontal: gutter.compact }]}>
        <StepLine at={at} count={steps.length} />
      </View>
      <ScrollView
        // A step starts at its top.
        key={step}
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={[styles.column, { paddingHorizontal: gutter.compact, paddingTop: 24, paddingBottom: 24 }]}
      >
        <Animated.View entering={FadeIn.duration(duration.base)} style={{ gap: 14 }}>
          <Text variant="display" accessibilityRole="header">
            {HEADS[step]}
          </Text>
          {!ready ? (
            prefs.isError || ref.isError || prefs.fetchStatus === 'paused' || ref.fetchStatus === 'paused' ? (
              <LoadError message="Couldn't load your settings. It needs a connection to your server." onRetry={() => void Promise.all([prefs.refetch(), ref.refetch()])} />
            ) : (
              <ActivityIndicator color={colors.textMuted} />
            )
          ) : step === 'where' ? (
            <Where
              country={country}
              countries={countries.map((c) => ({ value: c.code ?? '', label: c.name ?? c.code ?? '' }))}
              onCountry={setCountry}
              rotation={rotation}
              offered={offered}
              services={services}
              onService={(id) => setServices(services.includes(id) ? services.filter((x) => x !== id) : [...services, id])}
            />
          ) : step === 'titles' ? (
            <Titles country={country} slugs={mine.flatMap((s) => (s.chart_provider ? [s.chart_provider] : []))} names={mine.filter((s) => s.chart_provider).map((s) => s.provider_name ?? '')} picked={picked} onPick={pick} />
          ) : step === 'far' ? (
            <>
              <Text variant="muted">So Up next starts at the right episode.</Text>
              <Panel>
                {picked
                  .filter((p) => p.kind === 'tv')
                  .map((p) => (
                    <HowFar key={p.id} show={p} far={far[p.id] ?? { how: 'none' }} onFar={(f) => setFar((all) => ({ ...all, [p.id]: f }))} />
                  ))}
              </Panel>
            </>
          ) : (
            <>
              <Text variant="muted">You can change both in Settings.</Text>
              <Panel>
                <SpoilerSwitches only="hide_spoilers" setup />
                <EpisodeReminders setup />
              </Panel>
              <Panel>
                <Text variant="label" style={{ fontSize: 16 }}>
                  Coming from another app?
                </Text>
                <Text variant="muted">Bring your history from TV Time and others at your server’s address, on a computer, under Import.</Text>
              </Panel>
            </>
          )}
        </Animated.View>
      </ScrollView>
      <View style={[styles.column, { paddingHorizontal: gutter.compact, paddingTop: 12, paddingBottom: insets.bottom + 12, gap: 10 }]}>
        {error ? (
          <Text accessibilityLiveRegion="polite" style={{ color: colors.deltaDown }}>
            {error}
          </Text>
        ) : null}
        <View style={styles.buttons}>
          {at > 0 ? <Button kind="quiet" title="Back" disabled={busy} onPress={back} /> : null}
          <Button title={at === steps.length - 1 ? 'Finish' : 'Next'} busy={busy} disabled={!ready || !country} onPress={() => void next(false)} />
          {at < steps.length - 1 ? <Button kind="quiet" title="Skip" disabled={busy} onPress={() => void next(true)} /> : null}
        </View>
      </View>
    </View>
  );
}

/** P2: a line for each step, filled up to the one you're on. */
function StepLine({ at, count }: { at: number; count: number }) {
  const { colors } = useTheme();
  const reduced = useReduceMotion();
  return (
    <View style={styles.steps} accessible accessibilityLabel={`Step ${at + 1} of ${count}`}>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={[styles.step, { backgroundColor: colors.bgElevated }]}>
          <Animated.View
            style={[
              { height: 4, borderRadius: 2, width: i <= at ? '100%' : '0%', backgroundColor: colors.accentYours },
              reduced ? null : { transitionProperty: 'width', transitionDuration: duration.slow, transitionTimingFunction: easeOut },
            ]}
          />
        </View>
      ))}
    </View>
  );
}

type Service = NonNullable<NonNullable<ReturnType<typeof useRotation>['data']>['services']>[number];
function Where({
  country,
  countries,
  onCountry,
  rotation,
  offered,
  services,
  onService,
}: {
  country: string;
  countries: { value: string; label: string }[];
  onCountry: (c: string) => void;
  rotation: ReturnType<typeof useRotation>;
  offered: Service[];
  services: number[];
  onService: (id: number) => void;
}) {
  const [all, setAll] = useState(false);
  // One you pay for stays in view, however far down the list it is.
  const shown = all ? offered : offered.filter((s, i) => i < FEW_SERVICES || services.includes(s.provider_id!));
  const stuck = !rotation.data && (rotation.isError || rotation.fetchStatus === 'paused');
  return (
    <>
      <Text variant="muted">This decides the charts, services and prices you see.</Text>
      <Panel>
        <PickRow label="Country" value={country} options={countries} onPick={onCountry} />
      </Panel>
      <Text variant="label">Services you pay for</Text>
      {stuck ? <LoadError message="Couldn't load the services." busy={rotation.isFetching} onRetry={() => rotation.refetch()} /> : null}
      {!rotation.data && !stuck ? <Skeleton width="100%" height={130} radius={14} /> : null}
      {rotation.data && !offered.length ? <Text variant="muted">metareel doesn’t know any services here yet.</Text> : null}
      <View style={styles.chips}>
        {shown.map((s) => (
          <Chip
            key={s.provider_id}
            role="checkbox"
            label={s.provider_name ?? String(s.provider_id)}
            selected={services.includes(s.provider_id!)}
            onPress={() => onService(s.provider_id!)}
            leading={s.logo_path ? <ServiceLogo path={s.logo_path} /> : undefined}
          />
        ))}
        {shown.length < offered.length ? <Chip label="All services" onPress={() => setAll(true)} /> : null}
      </View>
    </>
  );
}

const GAP = 12;
function Titles({ country, slugs, names, picked, onPick }: { country: string; slugs: string[]; names: string[]; picked: Picked[]; onPick: (t: Picked) => void }) {
  const { colors, fonts, gutter } = useTheme();
  const { width } = useWindowDimensions();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), text ? 300 : 0);
    return () => clearTimeout(t);
  }, [text]);
  const searching = q.length >= 2;
  const search = useTitleSearch(q);
  const charts = useCountryCharts(country, slugs.length > 0);
  const onServices = popularOn(
    [...(charts.data?.movies ?? []), ...(charts.data?.tv_shows ?? [])].map((e) => ({ kind: tmdbKind(e.kind), id: e.tmdb_id ?? '', title: e.name, poster: e.poster_path, rank: e.rank, provider: e.provider ?? '' })),
    slugs,
  );
  // Nothing charts on them, or none picked: what is popular everywhere.
  const trending = useTrending();
  const waiting = slugs.length > 0 && charts.isPending && charts.fetchStatus !== 'paused';
  const popular: Picked[] = onServices.length
    ? onServices
    : (trending.data?.items ?? []).filter((t) => t.poster_path).slice(0, 21).map((t) => ({ kind: t.tmdb_kind, id: t.tmdb_id, title: t.title, poster: t.poster_path }));
  const found: Picked[] = (search.data?.results ?? []).map((r) => ({ kind: r.tmdb_kind === 'tv' ? 'tv' : 'movie', id: String(r.tmdb_id), title: r.title ?? '', poster: r.poster_path }));
  const has = (list: Picked[], t: Picked) => list.some((p) => p.kind === t.kind && p.id === t.id);
  // Ones found by searching stay in view once picked.
  const shown = searching ? found : [...picked.filter((p) => !has(popular, p)), ...popular];
  const failed = searching ? search.isError || search.fetchStatus === 'paused' : !popular.length && (trending.isError || trending.fetchStatus === 'paused');
  const loading = !failed && (searching ? !search.data || search.isPlaceholderData : waiting || (!popular.length && trending.isPending));
  const { tileWidth } = posterGrid(Math.min(width, MAX_WIDTH), gutter.compact, gutter.compact, GAP);
  return (
    <>
      <Text variant="muted">Pick a few shows and films.{onServices.length ? ` Popular on ${nameSome(names)} now.` : ''}</Text>
      <View style={[styles.field, { backgroundColor: colors.bgElevated }]}>
        <Icon name="search" size={20} color={colors.textMuted} />
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Search for any title"
          placeholderTextColor={colors.textMuted}
          returnKeyType="search"
          autoCorrect={false}
          accessibilityLabel="Search for any title"
          clearButtonMode="while-editing"
          style={[styles.input, { color: colors.textPrimary, fontFamily: fonts.sans }]}
        />
      </View>
      {failed ? <LoadError message={searching ? "Search didn't work. It needs a connection." : "Couldn't load the titles. It needs a connection."} onRetry={() => (searching ? search.refetch() : trending.refetch())} /> : null}
      {searching && !failed && !loading && !found.length ? <Text variant="muted">Nothing called “{q}”.</Text> : null}
      <View style={styles.posters}>
        {loading && !shown.length
          ? Array.from({ length: 9 }, (_, i) => <Skeleton key={i} width={tileWidth} height={Math.round(tileWidth * 1.5)} radius={12} />)
          : shown.map((t) => <Pick key={`${t.kind}:${t.id}`} title={t} width={tileWidth} on={has(picked, t)} onPress={() => onPick({ kind: t.kind, id: t.id, title: t.title, poster: t.poster })} />)}
      </View>
    </>
  );
}

/** P1: a poster to pick; a ring and a tick draw on it. */
function Pick({ title: t, width, on, onPress }: { title: Picked; width: number; on: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`${t.title}, ${t.kind === 'tv' ? 'show' : 'film'}`} style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}>
      <View style={[styles.poster, { width, height: Math.round(width * 1.5), backgroundColor: colors.bgElevated }]}>
        {t.poster ? (
          <PosterImage path={t.poster} width={width} radius={12} />
        ) : (
          <Text variant="caption" numberOfLines={5} style={{ textAlign: 'center', padding: 6 }}>
            {t.title}
          </Text>
        )}
        <View style={[StyleSheet.absoluteFill, { borderRadius: 12, borderCurve: 'continuous', borderWidth: on ? 3 : 0, borderColor: colors.accentYours }]} />
        <View style={[styles.ring, on ? { backgroundColor: colors.accentYours, borderColor: colors.accentYours } : { backgroundColor: 'rgba(0, 0, 0, 0.45)', borderColor: onArtwork }]}>
          <DrawnCheck on={on} size={18} color={colors.bgCanvas} />
        </View>
      </View>
    </Pressable>
  );
}

const HOW: [Far['how'], string][] = [
  ['none', 'Not yet'],
  ['part', 'Part-way'],
  ['all', 'Up to date'],
];
function HowFar({ show, far, onFar }: { show: Picked; far: Far; onFar: (f: Far) => void }) {
  const today = useToday();
  const q = useShow(show.id);
  const aired = airedOf(q.data?.seasons, today);
  const code = (e: (typeof aired)[number]) => `${e.season_number}:${e.episode_number}`;
  const last = aired[aired.length - 1];
  const failed = !q.data && (q.isError || q.fetchStatus === 'paused');
  return (
    <View style={{ gap: 6 }}>
      <View style={styles.show}>
        <Poster path={show.poster} title={show.title} width={48} />
        <View style={{ flex: 1, gap: 8 }}>
          <Text variant="label" style={{ fontSize: 16 }}>
            {show.title}
          </Text>
          <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={`How far you are in ${show.title}`}>
            {HOW.map(([how, label]) => (
              <Chip
                key={how}
                role="radio"
                label={label}
                selected={far.how === how}
                disabled={far.saved || (how !== 'none' && !last)}
                onPress={() => onFar({ how, upTo: how === 'all' ? code(last) : undefined })}
              />
            ))}
          </View>
        </View>
      </View>
      {failed ? <LoadError message="Couldn't load its episodes." busy={q.isFetching} onRetry={() => q.refetch()} /> : null}
      {q.data && !last ? <Text variant="muted">Nothing of it has aired yet.</Text> : null}
      {far.how === 'part' ? (
        <PickRow
          label="Last one you saw"
          placeholder="Choose"
          value={far.upTo ?? ''}
          disabled={far.saved}
          options={aired.map((e) => ({ value: code(e), label: episodeCode(e.season_number, e.episode_number) }))}
          onPick={(upTo) => onFar({ how: 'part', upTo })}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  column: { width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center' },
  steps: { flexDirection: 'row', gap: 6 },
  step: { flex: 1, height: 4, borderRadius: 2, overflow: 'hidden' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  field: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, borderRadius: 24, paddingHorizontal: 16 },
  input: { flex: 1, minHeight: 48, fontSize: 16, padding: 0 },
  posters: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  poster: { borderRadius: 12, borderCurve: 'continuous', overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', top: 6, right: 6, width: 28, height: 28, borderRadius: 14, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  show: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
});
