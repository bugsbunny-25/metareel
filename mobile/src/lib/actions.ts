import { type Href, router } from 'expo-router';

import { deviceTimeZone, episodeCode } from '@/lib/format';
import { tickHaptic } from '@/lib/haptics';
import { enqueue, episodeQueued, outbox, retryWrite } from '@/offline';

import { announce } from './announce';

type Target = { kind: 'movie' | 'tv'; id: string; title?: string; poster?: string | null };
/** With the tapped poster's tag (usePosterTag), the poster moves to the title page. */
type TitleTarget = Target & { tag?: string };

/** Opens the log sheet for a movie or one episode. */
export function openLog(t: Target & { season?: number; episode?: number }) {
  router.push({
    pathname: '/log',
    params: {
      kind: t.kind,
      id: t.id,
      title: t.title ?? '',
      poster: t.poster ?? '',
      ...(t.season != null ? { season: String(t.season), episode: String(t.episode) } : {}),
    },
  });
}

/** A movie's or show's page, as a link target (carries title and poster for the first frame). */
export function titleHref(t: TitleTarget): Href {
  const extra = { ...(t.title ? { title: t.title } : {}), ...(t.poster ? { poster: t.poster } : {}), ...(t.tag ? { tag: t.tag } : {}) };
  return t.kind === 'tv' ? { pathname: '/show/[id]', params: { id: t.id, ...extra } } : { pathname: '/title/[kind]/[id]', params: { kind: t.kind, id: t.id, ...extra } };
}

export function openTitle(t: TitleTarget) {
  router.push(titleHref(t));
}

/** Opens a person (cast or crew) in the current tab. */
export function openPerson(id: number) {
  router.push({ pathname: '/person/[id]', params: { id: String(id) } });
}

/** Opens one episode's details. */
export function openEpisode(show: string, season: number, episode: number) {
  router.push({ pathname: '/episode/[show]/[season]/[episode]', params: { show, season: String(season), episode: String(episode) } });
}

/**
 * Marks one episode watched now (queued; marking skips episodes already
 * watched). A second tap while it's queued does nothing, and ticking one the
 * server refused tries that mark again.
 */
export function markEpisode(showId: string, title: string, season: number, episode: number, scope: 'episode' | 'up_to' = 'episode') {
  if (scope === 'episode') {
    const items = outbox.items();
    if (episodeQueued(items, showId, season, episode)) return;
    const refused = items.find((i) => i.kind === 'episodes' && i.status === 'failed' && i.meta?.show === showId && i.meta?.season === season && i.meta?.episode === episode && i.meta?.scope === scope);
    if (refused) {
      void retryWrite(refused.id);
      tickHaptic();
      return;
    }
  }
  enqueue({
    kind: 'episodes',
    method: 'POST',
    path: `/api/v1/me/shows/${showId}/watched`,
    body: {
      scope,
      season_number: season,
      episode_number: episode,
      include_specials: false,
      ended_at: new Date().toISOString(),
      tz: deviceTimeZone(),
      time_precision: 'minute',
    },
    label: `${title} ${scope === 'up_to' ? 'up to ' : ''}${episodeCode(season, episode)}`,
    meta: { show: showId, season, episode, scope },
  });
  // Same moment as the control turning pending.
  tickHaptic();
  announce(`${scope === 'up_to' ? 'Up to ' : ''}${episodeCode(season, episode)} marked watched`);
}

/** Adds a title to the watchlist or takes it off (queued; both are idempotent). */
export function setWatchlist(t: Target, on: boolean) {
  // A new choice replaces one the server refused.
  for (const i of outbox.items()) if (i.kind === 'watchlist' && i.status === 'failed' && i.meta?.kind === t.kind && i.meta?.id === t.id) outbox.discard(i.id);
  enqueue({
    kind: 'watchlist',
    method: on ? 'PUT' : 'DELETE',
    path: `/api/v1/me/watchlist/${t.kind}/${t.id}`,
    body: on ? {} : undefined,
    label: `${on ? 'Add' : 'Remove'} ${t.title ?? 'title'} ${on ? 'to' : 'from'} the watchlist`,
    meta: { kind: t.kind, id: t.id, on },
  });
  announce(on ? 'Added to your watchlist' : 'Removed from your watchlist');
}
