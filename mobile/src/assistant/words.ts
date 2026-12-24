import type { components } from '@/api/schema';
import { leadPicks, type Pick } from '@/data/lead';
import { moviesSplit } from '@/data/collections';
import { nameAfterCode, type Hides } from '@/data/spoilers';
import { episodeCode, runtimeText, year } from '@/lib/format';

// What Siri, Shortcuts and Android's app functions know (docs/design/app-spec.html): the shows you're
// watching, the films on your watchlist, your lists, and two answers written out in advance.

type Show = components['schemas']['ShowQueueItem'];
type Film = components['schemas']['TrackedTitleState'];
type Streaming = components['schemas']['WatchlistInsights']['streaming_now'];
type List = { id: number; name: string; title_count: number };

export type Snapshot = {
  /** The account it belongs to. */
  owner: string;
  /** When it was loaded: an old answer says so. */
  at: number;
  next: string;
  pick: string;
  shows: { id: string; title: string; season: number; episode: number; subtitle: string }[];
  films: { id: string; title: string; subtitle: string }[];
  lists: { id: string; title: string; subtitle: string }[];
};
export type Shortcut = { id: 'next' | 'log' | 'watchlist' | 'search'; label: string; longLabel: string; url: string };

/** Siri offers every one by name, so not hundreds. */
const MAX_NAMES = 60;
const ORDER = { new_episodes: 0, watching: 1 } as const;

/** Shows with an aired episode to watch, in Tonight's order: the one watched last first. */
export function watching(shows: Show[], today: string): Show[] {
  return shows
    .filter((s) => s.tmdb_id && s.next_episode && (s.next_episode.air_date ?? today) <= today && s.stage && s.stage in ORDER && !!s.watched_episodes)
    .sort((a, b) => (b.last_watched_at ?? '').localeCompare(a.last_watched_at ?? ''));
}

const spoken = (season?: number, episode?: number) => `season ${season ?? 0} episode ${episode ?? 0}`;
const and = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** "The Pitt, season 1 episode 4. Then MobLand and VisionQuest." */
export function nextText(shows: Show[]): string {
  if (!shows.length) return 'Nothing is waiting. You’re up to date.';
  const [first, ...rest] = shows;
  const then = rest.slice(0, 2).map((s) => s.title ?? '');
  return `${first.title}, ${spoken(first.next_episode!.season_number, first.next_episode!.episode_number)}.${then.length ? ` Then ${and(then)}.` : ''}`;
}

/** Tonight's pick and why, as a sentence. */
export function pickText(p: Pick | undefined): string {
  if (!p) return 'Nothing to pick from yet. Follow a show or put a film on your watchlist.';
  if (p.kind === 'tv') {
    const why = p.why === 'aired' ? 'It’s a new episode.' : p.why === 'now' ? 'You’re watching it now.' : 'You’re in the middle of it.';
    return `${p.title}${p.episode != null ? `, ${spoken(p.season, p.episode)}` : ''}. ${why}`;
  }
  if (p.why === 'now') return `${p.title}. You’re watching it now.`;
  const facts = [runtimeText(p.runtime), p.service ? `on ${p.service}` : ''].filter(Boolean).join(', ');
  return `${p.title}${facts ? `, ${facts}` : ''}. It’s on your watchlist.`;
}

export function snapshotOf(d: { owner: string; at: number; today: string; hides: Hides; shows: Show[]; watchlist: Film[]; streaming?: Streaming; lists: List[] }): Snapshot {
  const next = watching(d.shows, d.today);
  const films = moviesSplit(d.watchlist, d.today).toWatch;
  return {
    owner: d.owner,
    at: d.at,
    next: nextText(next),
    pick: pickText(leadPicks({ shows: d.shows, watchlist: d.watchlist, streaming: d.streaming ?? [], today: d.today, hides: d.hides })[0]),
    shows: next.slice(0, MAX_NAMES).map((s) => {
      const e = s.next_episode!;
      return {
        id: s.tmdb_id!,
        title: s.title ?? '',
        season: e.season_number ?? 0,
        episode: e.episode_number ?? 0,
        subtitle: [episodeCode(e.season_number, e.episode_number), nameAfterCode(e, d.hides)].filter(Boolean).join(' · '),
      };
    }),
    films: films.flatMap((f) => (f.tmdb_id && f.title ? [{ id: f.tmdb_id, title: f.title, subtitle: year(f.release_date) }] : [])).slice(0, MAX_NAMES),
    lists: d.lists.slice(0, MAX_NAMES).map((l) => ({ id: String(l.id), title: l.name, subtitle: `${l.title_count} ${l.title_count === 1 ? 'title' : 'titles'}` })),
  };
}

/** The four under the app's icon on Android. Without a show in progress, three. */
export function shortcutsOf(s: Snapshot): Shortcut[] {
  const next = s.shows[0];
  return [
    ...(next
      ? [{ id: 'next' as const, label: `Next: ${next.title}`, longLabel: `Next: ${next.title} ${episodeCode(next.season, next.episode)}`, url: `metareel:///episode/${next.id}/${next.season}/${next.episode}` }]
      : []),
    { id: 'log', label: 'Log a film', longLabel: 'Log a film', url: 'metareel:///search?mode=log' },
    { id: 'watchlist', label: 'Watchlist', longLabel: 'Watchlist', url: 'metareel:///movies' },
    { id: 'search', label: 'Search', longLabel: 'Search', url: 'metareel:///find' },
  ];
}
