import type { components } from '@/api/schema';
import { episodeCode, tmdbKind } from '@/lib/format';

import { daysUntil } from './collections';
import { movement } from './scope';
import { mergeServices, serviceOf } from './services';
import type { TitleState } from './title-state';

// Discover on the phone (docs/design/app-spec.html): what each section shows, worked out from what
// the server sends. The queries are in discover-queries.ts, the screens in screens/Discover*.tsx.

type Schemas = components['schemas'];
type Kind = 'movie' | 'tv';
export type KindFilter = 'all' | Kind;

/** A title in Discover, whatever it came from. */
export type Found = {
  key: string;
  kind: Kind;
  id: string;
  title: string;
  poster?: string | null;
  /** The muted line under it. */
  line?: string;
  imdb?: number | null;
  year?: number | null;
  genres?: string[];
  /** Services it streams on here. */
  services?: string[];
  date?: string;
  from?: string;
};

export type Families = Map<number, string>;
/** One of your services, as the charts and the release lists know it. */
export type MyService = { slug: string; name: string };

/** The services you pay for that have release lists; without any, the most used one here. */
export function myServices(rotation: NonNullable<Schemas['RotationResponse']['services']>, paid: readonly number[] = []): { services: MyService[]; chosen: boolean; all: MyService[] } {
  const all = rotation.flatMap((s) => (s.chart_provider ? [{ slug: s.chart_provider, name: s.provider_name ?? s.chart_provider, ids: s.provider_ids ?? [s.provider_id ?? 0] }] : []));
  const mine = all.filter((s) => s.ids.some((id) => paid.includes(id)));
  const plain = ({ slug, name }: MyService) => ({ slug, name });
  return { services: (mine.length ? mine : all.slice(0, 1)).map(plain), chosen: mine.length > 0, all: all.map(plain) };
}

const and = (list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
/** "Netflix and HBO Max"; past three, how many. */
export const namesOf = (services: MyService[]) => (services.length > 3 ? `${services.length} services` : and(services.map((s) => s.name)));

export const unseen = (s: Pick<TitleState, 'watched'>) => !s.watched;
export const ofKind = <T extends { kind: Kind }>(list: T[], kind: KindFilter) => (kind === 'all' ? list : list.filter((t) => t.kind === kind));

/** The first of each title. */
export function once<T extends { kind: Kind; id: string }>(list: T[]): T[] {
  const seen = new Set<string>();
  return list.filter((t) => !seen.has(`${t.kind}:${t.id}`) && !!seen.add(`${t.kind}:${t.id}`));
}

const kindWord = (kind: Kind) => (kind === 'tv' ? 'Show' : 'Film');

/** "Today", "Yesterday", else the weekday: when a title arrived. */
export function dayAgo(date: string, today: string): string {
  const ago = -daysUntil(date, today);
  if (ago <= 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  return new Date(`${date.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' });
}

/** What your services added, newest first, the services taking turns within a day. */
export function newTitles(lists: { service: MyService; items: Schemas['ReleaseItem'][] }[], today: string): Found[] {
  const all = lists.flatMap(({ service, items }) =>
    items.flatMap((i, at) => (i.tmdb_id ? [{ i, at, service, date: i.date ?? '' }] : [])),
  );
  all.sort((a, b) => b.date.localeCompare(a.date) || a.at - b.at);
  return once(
    all.map(({ i, service, date }) => ({
      key: `${i.kind}-${i.tmdb_id}`,
      kind: i.kind,
      id: i.tmdb_id!,
      title: i.title,
      poster: i.poster_url,
      line: [i.season_number ? `Season ${i.season_number}` : kindWord(i.kind), date ? dayAgo(date, today) : ''].filter(Boolean).join(' · '),
      imdb: i.imdb_rating,
      year: i.year,
      genres: i.genres,
      services: [service.name],
      date,
    })),
  );
}

type Gem = NonNullable<Schemas['HiddenGemsResponse']['items']>[number];
export const gemTitles = (items: Gem[], families: Families): Found[] =>
  items.flatMap((i) =>
    i.tmdb_id && i.kind
      ? [
          {
            key: `${i.kind}-${i.tmdb_id}`,
            kind: i.kind,
            id: i.tmdb_id,
            title: i.title ?? '',
            poster: i.poster_path,
            line: [kindWord(i.kind), i.year].filter(Boolean).join(' · '),
            imdb: i.imdb_rating,
            year: i.year,
            genres: i.genres,
            services: mergeServices(i.streaming_here ?? [], { families }).map((s) => s.name),
          },
        ]
      : [],
  );

const THE = /^(United|Netherlands|Philippines|Czech Republic|Dominican Republic)/;
/** "the UK", "Türkiye": a country inside a sentence. */
export function countryText(code: string, names: Map<string, string>): string {
  if (code === 'US' || code === 'GB') return code === 'US' ? 'the US' : 'the UK';
  const name = names.get(code) ?? code;
  return THE.test(name) ? `the ${name}` : name;
}

type Elsewhere = NonNullable<Schemas['ElsewhereResponse']['items']>[number];
export const elsewhereTitles = (items: Elsewhere[], names: Map<string, string>): Found[] =>
  items.flatMap((i) => {
    if (!i.tmdb_id || !i.kind) return [];
    const best = [...(i.countries ?? [])].sort((a, b) => (a.best_rank ?? 99) - (b.best_rank ?? 99))[0];
    return [
      {
        key: `${i.kind}-${i.tmdb_id}`,
        kind: i.kind,
        id: i.tmdb_id,
        title: i.title ?? '',
        poster: i.poster_path,
        line: best?.best_rank ? `#${best.best_rank} in ${countryText(best.country ?? '', names)}` : kindWord(i.kind),
        imdb: i.imdb_rating,
        year: i.year,
      },
    ];
  });

export type Breakout = { key: string; kind: Kind; id: string; title: string; poster?: string | null; backdrop?: string | null; reason: string };
/** How many titles the big card goes through. */
const BREAKOUTS = 5;
export function breakouts(items: Schemas['Breakout'][], names: Map<string, string>): Breakout[] {
  return items
    .flatMap((b) => {
      const on = b.countries ?? [];
      if (!b.tmdb_id || !on.length) return [];
      const kind = b.tmdb_kind ?? tmdbKind(b.kind);
      const entered = on.every((c) => c.movement === 'entered');
      const best = [...on].sort((a, c) => (a.rank ?? 99) - (c.rank ?? 99))[0];
      return [
        {
          key: `${kind}-${b.tmdb_id}`,
          kind,
          id: b.tmdb_id,
          title: b.name ?? '',
          poster: b.poster_path,
          backdrop: b.backdrop_path,
          reason: `${entered ? 'New in' : 'Rising in'} the Top 10 in ${on.length} countries this week, #${best.rank} in ${countryText(best.country ?? '', names)}`,
        },
      ];
    })
    .slice(0, BREAKOUTS);
}

/** Something on its way: a film, a season or some episodes, on one day. */
export type Coming = { key: string; date: string; kind: Kind; id: string; title: string; poster?: string | null; what: string; service?: string; season: boolean };

type CalendarItem = NonNullable<Schemas['CalendarResponse']['items']>[number];
/** Films and seasons your services announced, with the episodes that air, by day. A show's episodes say more than its season, so they win. */
export function comingUp(
  { calendar, upcoming, families, only }: { calendar: CalendarItem[]; upcoming: { service: MyService; items: Schemas['ReleaseItem'][] }[]; families: Families; /** Only on these services. */ only?: ReadonlySet<string> },
  today: string,
): Coming[] {
  const by = new Map<string, Coming>();
  for (const c of calendar) {
    if (!c.air_date || !c.tmdb_id || c.air_date < today) continue;
    const on = [...new Set((c.offers ?? []).map((o) => serviceOf(o, families)))];
    const service = only ? on.find((s) => only.has(s)) : on[0];
    if (only && !service) continue;
    const eps = c.episodes ?? [];
    const first = eps[0]?.episode_number;
    const last = eps.at(-1)?.episode_number;
    const key = `${c.air_date}:tv:${c.tmdb_id}`;
    const had = by.get(key);
    if (had) continue;
    by.set(key, {
      key,
      date: c.air_date,
      kind: 'tv',
      id: c.tmdb_id,
      title: c.title ?? '',
      poster: c.poster_path,
      what: `${episodeCode(c.season_number, first)}${last && last !== first ? `–E${String(last).padStart(2, '0')}` : ''}`,
      service,
      season: !!c.season_premiere,
    });
  }
  const airing = new Set([...by.values()].map((c) => c.id));
  for (const { service, items } of upcoming) {
    for (const i of items) {
      if (!i.tmdb_id || !i.date || i.date < today || (i.kind === 'tv' && airing.has(i.tmdb_id))) continue;
      const key = `${i.date}:${i.kind}:${i.tmdb_id}`;
      if (by.has(key)) continue;
      by.set(key, { key, date: i.date, kind: i.kind, id: i.tmdb_id, title: i.title, poster: i.poster_url, what: i.season_number ? `Season ${i.season_number}` : kindWord(i.kind), service: service.name, season: i.kind === 'tv' });
    }
  }
  return [...by.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Days in order, with what comes on each; yours first within a day. */
export function byDay(list: Coming[], yours: (c: Coming) => boolean): { date: string; items: Coming[] }[] {
  const days = new Map<string, Coming[]>();
  for (const c of list) days.set(c.date, [...(days.get(c.date) ?? []), c]);
  return [...days].map(([date, items]) => ({ date, items: [...items].sort((a, b) => Number(yours(b)) - Number(yours(a))) }));
}

export type Climber = { key: string; kind: Kind; id: string; title: string; poster?: string | null; rank: number; by: number; provider: string; shows: boolean };
/** What went up most since the last chart, over every service; each title once, at its biggest climb. */
export function climbers(charts: { movies?: Schemas['Top10Result'][]; tv_shows?: Schemas['Top10Result'][] }): Climber[] {
  const all = ([['movies', charts.movies], ['tv_shows', charts.tv_shows]] as const).flatMap(([category, rows]) =>
    (rows ?? []).flatMap((r) => {
      const m = movement(r as { rank: number; previous_rank: number | null; days_in_top10: number });
      return r.tmdb_id && m.type === 'up'
        ? [{ key: `${r.provider}-${category}-${r.tmdb_id}`, kind: tmdbKind(r.kind), id: r.tmdb_id, title: r.name, poster: r.poster_path, rank: r.rank, by: m.by, provider: r.provider ?? '', shows: category === 'tv_shows' }]
        : [];
    }),
  );
  return once(all.sort((a, b) => b.by - a.by || a.rank - b.rank));
}
