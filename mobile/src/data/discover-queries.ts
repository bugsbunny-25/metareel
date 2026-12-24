import { keepPreviousData, onlineManager, type Query, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

import { unwrap } from '@/api/client';
import type { components } from '@/api/schema';
import { api } from '@/auth/session';

import { addDays } from './collections';
import { countryText, type Families, type KindFilter, type MyService, myServices } from './discover';
import { usePreferences, useRotation } from './queries';
import { useChartReference, useScope } from './scope';
import { familyMap } from './services';

// What Discover reads. Charts and lists change a few times a day at most, so everything is kept an
// hour. While a filter's answer is on its way, the last one stays (P10).

const HOUR = 60 * 60_000;
type Release = components['schemas']['ReleaseItem'];

/** What the Discover page itself is made of, for a pull and for saying how old it is. */
const PAGE = new Set(['breakouts', 'new-on-service', 'coming-to-service', 'discover-calendar', 'country-charts', 'hidden-gems', 'elsewhere', 'longest', 'chart-people']);
const onPage = { type: 'active' as const, predicate: (q: Query) => PAGE.has(String(q.queryKey[0])) };

/** Loads what the page shows again, as far down as you have been. */
export function useRefreshDiscover() {
  const client = useQueryClient();
  // Offline it would wait for a connection, with the spinner on.
  return () => (onlineManager.isOnline() ? client.refetchQueries(onPage) : undefined);
}

/** Offline: when the oldest part of the page was loaded. Null with a connection or nothing loaded. */
export function useDiscoverFrom(): number | null {
  const client = useQueryClient();
  const online = useSyncExternalStore((f) => onlineManager.subscribe(f), () => onlineManager.isOnline());
  if (online) return null;
  const at = client.getQueryCache().findAll(onPage).flatMap((q) => (q.state.data ? [q.state.dataUpdatedAt] : []));
  return at.length ? Math.min(...at) : null;
}

/** Where you watch: the country, your services with a release list, and which plan belongs to which service. */
export function useWhereYouWatch() {
  const prefs = usePreferences();
  const { country, provider } = useScope({ country: prefs.data?.country, provider: prefs.data?.provider });
  const rotation = useRotation(country);
  const families: Families = familyMap(rotation.data?.services);
  const paid = prefs.data?.services ?? [];
  const { services, chosen, all } = myServices(rotation.data?.services ?? [], paid);
  const names = useCountryNames();
  // `here` is the country inside a sentence: "the US".
  return { country, here: countryText(country, names), provider, services, all, chosen, families, rotation, ready: !!rotation.data && !!prefs.data };
}

/** Country names by code, for sentences. */
export function useCountryNames(): Map<string, string> {
  return new Map((useChartReference().data?.countries ?? []).map((c) => [c.code ?? '', c.name ?? c.code ?? '']));
}

type Lists = { data: { service: MyService; items: Release[] }[] | undefined; isPending: boolean; isError: boolean; paused: boolean; at: number; refetch: () => void };
/** One release list per service, as one: shown as soon as any has come, failed only when none did. */
function useReleases(which: 'new' | 'upcoming', country: string, services: MyService[], enabled: boolean): Lists {
  return useQueries({
    queries: services.map((s) => ({
      queryKey: [which === 'new' ? 'new-on-service' : 'coming-to-service', country, s.slug],
      enabled: enabled && !!country,
      staleTime: HOUR,
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const params = { path: { country, service: s.slug } };
        return unwrap(which === 'new' ? await api.GET('/api/v1/titles/new/{country}/{service}', { params, signal }) : await api.GET('/api/v1/titles/upcoming/{country}/{service}', { params, signal }));
      },
    })),
    combine: (rs) => {
      const got = rs.flatMap((r, i) => (r.data ? [{ service: services[i], items: r.data.items }] : []));
      return {
        data: got.length ? got : undefined,
        isPending: !got.length && rs.some((r) => r.isPending),
        isError: !got.length && rs.some((r) => r.isError),
        paused: rs.some((r) => r.fetchStatus === 'paused'),
        at: Math.max(0, ...rs.map((r) => r.dataUpdatedAt)),
        refetch: () => rs.forEach((r) => void r.refetch()),
      };
    },
  });
}
export const useNewOnMyServices = (country: string, services: MyService[], enabled = true) => useReleases('new', country, services, enabled);

/** Titles your services announced, and the episodes airing in the next `days`. */
export function useComing(country: string, services: MyService[], today: string, days: number, enabled = true) {
  const upcoming = useReleases('upcoming', country, services, enabled);
  const to = addDays(today, days - 1);
  const calendar = useQuery({
    queryKey: ['discover-calendar', country, today, to],
    enabled: enabled && !!country,
    staleTime: HOUR,
    queryFn: async ({ signal }) => unwrap(await api.GET('/api/v1/calendar/{country}', { params: { path: { country }, query: { from: today, to } }, signal })),
  });
  return {
    calendar: calendar.data?.items ?? [],
    upcoming: upcoming.data ?? [],
    isPending: !calendar.data && !upcoming.data && (calendar.isPending || upcoming.isPending),
    isError: !calendar.data && !upcoming.data && (calendar.isError || upcoming.isError),
    paused: calendar.fetchStatus === 'paused' || upcoming.paused,
    refetch: () => {
      void calendar.refetch();
      upcoming.refetch();
    },
  };
}

/** Titles rising in several countries this week. */
export function useBreakouts(enabled = true) {
  return useQuery({
    queryKey: ['breakouts', 7],
    enabled,
    staleTime: HOUR,
    queryFn: async ({ signal }) => unwrap(await api.GET('/api/v1/breakouts', { params: { query: { window: 7 } }, signal })),
  });
}

/** Every service's charts in a country, with yesterday's ranks. */
export function useCountryCharts(country: string, enabled = true) {
  return useQuery({
    queryKey: ['country-charts', country],
    enabled: enabled && !!country,
    staleTime: HOUR / 2,
    queryFn: async ({ signal }) => unwrap(await api.GET('/api/v1/top10/{country}', { params: { path: { country } }, signal })),
  });
}

/** The best rated titles streaming here that aren't charting; the filters run on the phone. */
export function useGems(country: string, enabled = true) {
  return useQuery({
    queryKey: ['hidden-gems', country, 200],
    enabled: enabled && !!country,
    staleTime: HOUR,
    queryFn: async ({ signal }) => unwrap(await api.GET('/api/v1/discover/{country}/hidden-gems', { params: { path: { country }, query: { limit: 200 } }, signal })),
  });
}

export function useElsewhere(country: string, enabled = true) {
  return useQuery({
    queryKey: ['elsewhere', country, 100],
    enabled: enabled && !!country,
    staleTime: HOUR,
    queryFn: async ({ signal }) => unwrap(await api.GET('/api/v1/discover/{country}/elsewhere', { params: { path: { country }, query: { limit: 100 } }, signal })),
  });
}

export type Span = 'year' | 'months';
/** The titles longest at #1 in a country: this calendar year, or the last twelve months (the server's most). */
export function useLongest(country: string, { kind, span, provider, today, limit = 50 }: { kind: KindFilter; span: Span; provider?: string; today: string; limit?: number }, enabled = true) {
  const from = span === 'year' ? `${today.slice(0, 4)}-01-01` : addDays(today, -365);
  return useQuery({
    queryKey: ['longest', country, kind, span, provider ?? '', limit, today],
    enabled: enabled && !!country,
    staleTime: HOUR,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/api/v1/leaderboards', {
          params: { query: { period: 'custom', from, to: today, country, provider, sort: 'days_at_number_1', limit, ...(kind === 'all' ? {} : { kind: kind === 'tv' ? 'tv_show' : 'movie' }) } },
          signal,
        }),
      ),
  });
}

export type Role = 'actor' | 'director' | 'writer';
/** Whose titles earned the most Top 10 points in the last 90 days. */
export function usePeopleOnCharts(country: string, { kind, role = 'actor', limit = 50 }: { kind: KindFilter; role?: Role; limit?: number }, enabled = true) {
  return useQuery({
    queryKey: ['chart-people', country, kind, role, limit],
    enabled: enabled && !!country,
    staleTime: HOUR,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/api/v1/analytics/people', { params: { query: { country, role, limit, ...(kind === 'all' ? {} : { kind: kind === 'tv' ? 'tv_show' : 'movie' }) } }, signal })),
  });
}

/** Netflix's own weekly Top 10, worldwide or in a country. */
export function useNetflixWeek(country: string | null) {
  return useQuery({
    queryKey: ['netflix-week', country ?? ''],
    staleTime: HOUR,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      unwrap(country ? await api.GET('/api/v1/netflix/top10/{country}', { params: { path: { country } }, signal }) : await api.GET('/api/v1/netflix/top10', { signal })),
  });
}

/** People by name, for the search field. */
export function usePeopleSearch(q: string) {
  return useQuery({
    queryKey: ['search-people', q],
    enabled: q.trim().length >= 2,
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => unwrap(await api.GET('/api/v1/me/people/search', { params: { query: { q: q.trim(), limit: 8 } }, signal })),
  });
}
