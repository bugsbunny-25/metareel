import Storage from 'expo-sqlite/kv-store';
import { useSyncExternalStore } from 'react';

import { SETUP_KEY } from '@/auth/user-data';

// First-run setup (docs/design/app-spec.html, First-run setup): when it opens by itself, where it
// goes on, and what it offers. The web's copy is app/src/lib/setup.js.

export type Picked = { kind: 'movie' | 'tv'; id: string; title: string; poster?: string | null };
export type Step = 'where' | 'titles' | 'far' | 'last';
export type Saved = { step: Step; picked: Picked[]; again?: boolean };

/** Where this account left setup on this phone, or null. */
export function savedSetup(): Saved | null {
  try {
    return JSON.parse(Storage.getItemSync(SETUP_KEY) ?? 'null') as Saved | null;
  } catch {
    return null;
  }
}
export function saveSetup(state: Saved | null) {
  try {
    if (state) Storage.setItemSync(SETUP_KEY, JSON.stringify(state));
    else Storage.removeItemSync(SETUP_KEY);
  } catch {
    // Not kept: setup starts over next time.
  }
}

/** Whether to open setup by itself: never for an account in use, unless setup itself put things in it. */
export const opensItself = ({ done, empty, saved }: { done: boolean; empty: boolean; saved: Saved | null }) => !done && (empty || (!!saved && !saved.again));

/** The steps for this run: how far you are only with a show picked. */
export const stepsFor = (picked: Picked[]): Step[] => ['where', 'titles', ...(picked.some((p) => p.kind === 'tv') ? (['far'] as const) : []), 'last'];

/** The country to start with: the saved one, else the phone's region when it has charts. */
export function guessCountry(saved: string | undefined, region: string | undefined, charted: string[], fallback: string): string {
  if (saved) return saved;
  return region && charted.includes(region) ? region : fallback;
}

/** The phone's region ("GB"), from its language setting; never its location. */
export function deviceRegion(): string | undefined {
  try {
    return new Intl.Locale(Intl.DateTimeFormat().resolvedOptions().locale).region;
  } catch {
    return undefined;
  }
}

type Entry = Picked & { rank: number; provider: string };
const MAX = 21;
/** What to pick from: today's Top 10s of the services picked (chart slugs), best places first, shows and films in turn. */
export function popularOn(entries: Entry[], slugs: string[]): Entry[] {
  const best = new Map<string, Entry>();
  for (const e of entries) {
    if (!e.id || !e.poster || !slugs.includes(e.provider)) continue;
    const k = `${e.kind}:${e.id}`;
    if (!best.has(k) || e.rank < best.get(k)!.rank) best.set(k, e);
  }
  const of = (kind: Picked['kind']) => [...best.values()].filter((e) => e.kind === kind).sort((a, b) => a.rank - b.rank);
  const tv = of('tv');
  const movies = of('movie');
  const out: Entry[] = [];
  for (let i = 0; i < Math.max(tv.length, movies.length); i++) out.push(...[tv[i], movies[i]].filter(Boolean));
  return out.slice(0, MAX);
}

/** "Netflix", "Netflix and HBO Max", "Netflix, HBO Max and 2 more". */
export function nameSome(names: string[]): string {
  if (names.length <= 2) return names.join(' and ');
  return names.length === 3 ? `${names[0]}, ${names[1]} and ${names[2]}` : `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

/** Aired episodes of a show, oldest first, without specials. */
export const airedOf = <E extends { air_date?: string | null }>(seasons: { season_number?: number; episodes?: E[] | null }[] = [], today: string): E[] =>
  seasons.filter((s) => (s.season_number ?? 0) > 0).flatMap((s) => (s.episodes ?? []).filter((e) => !!e.air_date && e.air_date <= today));

// Setup ends on Tonight, which says once that it is ready.
let finished = false;
const listeners = new Set<() => void>();
export function setSetupFinished(on: boolean) {
  finished = on;
  listeners.forEach((l) => l());
}
export const useSetupFinished = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => finished,
  );
