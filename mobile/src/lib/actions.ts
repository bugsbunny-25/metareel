import * as Crypto from 'expo-crypto';
import { type Href, router } from 'expo-router';

import type { components } from '@/api/schema';
import { gapText, passedGap } from '@/data/ahead';
import { deviceTimeZone, episodeCode } from '@/lib/format';
import { tickHaptic } from '@/lib/haptics';
import { enqueue, episodeQueued, listWrite, outbox, retryWrite } from '@/offline';
import { episodeOp } from '@/offline/writes';
import { relogInput } from '@/log/relog';
import { type Before, undo, unlist, unwatch, unwatchRun } from '@/offline/undo';
import { queryClient } from '@/query/client';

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

/** Opens Discover and its search, for a page with nothing on it yet. */
export const findTitle = () => router.navigate('/find');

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
 * server refused tries that mark again. `gap`: unticked episodes before it, which the line then
 * offers to tick too (data/ahead.ts).
 */
export function markEpisode(showId: string, title: string, season: number, episode: number, scope: 'episode' | 'up_to' = 'episode', gap: Gap = []) {
  const label = `${title} ${episodeCode(season, episode)}`;
  // Only the one episode: an "up to" says how many it marks before it does.
  const t = { kind: 'tv' as const, id: showId, title };
  const asks = scope === 'episode' && gap.length > 0;
  const offer = (item: number) => {
    if (scope === 'up_to') undo.dismiss();
    else if (asks) undo.ask(gapText(gap, season), item, unwatch(t, label), { label: 'Tick them too', run: () => tickGap(t, season, episode, gap), passed: () => passedGap(showId) });
    else undo.offer(`${label} watched`, item, unwatch(t, label));
  };
  if (scope === 'episode') {
    const items = outbox.items();
    if (episodeQueued(items, showId, season, episode)) return;
    const refused = items.find((i) => i.kind === 'episodes' && i.status === 'failed' && i.meta?.show === showId && i.meta?.season === season && i.meta?.episode === episode && i.meta?.scope === scope);
    if (refused) {
      void retryWrite(refused.id);
      offer(refused.id);
      tickHaptic();
      return;
    }
  }
  const item = enqueue(episodeOp({ show: showId, title, season, episode, scope, endedAt: new Date().toISOString(), tz: deviceTimeZone() }));
  offer(item);
  // Same moment as the control turning pending.
  tickHaptic();
  announce(`${scope === 'up_to' ? 'Up to ' : ''}${episodeCode(season, episode)} marked watched${scope === 'up_to' ? '' : asks ? `. ${gapText(gap, season)}. Tick them too is available.` : '. Undo is available.'}`);
}

type Gap = { season_number?: number; episode_number?: number }[];
/** The answer to the line that names a gap: ticks everything before the episode, and one Undo covers the lot. */
function tickGap(t: { kind: 'tv'; id: string; title: string }, season: number, episode: number, gap: Gap) {
  const op = episodeOp({ show: t.id, title: t.title, season, episode, scope: 'up_to', endedAt: new Date().toISOString(), tz: deviceTimeZone() });
  const text = `${gap.length + 1} episodes watched`;
  undo.also(text, enqueue(op), unwatchRun(t, op.label));
  tickHaptic();
  announce(`${text}. Undo is available.`);
}

/** What a title was before a watchlist change, from what this phone last read; undefined when it hasn't. */
function stateBefore(kind: 'movie' | 'tv', id: string): Before | null | undefined {
  const mine = queryClient.getQueryData<{ state?: Before | null }>(['my-title', kind, id]);
  if (mine) return mine.state ?? null;
  const library = queryClient.getQueryData<{ titles?: (Before & { tmdb_kind?: string; tmdb_id?: string })[] }>(['library']);
  return library ? (library.titles?.find((t) => t.tmdb_kind === kind && t.tmdb_id === id) ?? null) : undefined;
}

/**
 * Puts a title in one of your lists or takes it out (queued; both are idempotent). Taking one out
 * offers Undo, which puts it back where it was; putting one in is undone by the same tap.
 */
export function setInList(list: { id: number; name: string }, t: Target & { release_date?: string | null }, on: boolean, position?: number) {
  // A new choice replaces one the server refused.
  for (const i of outbox.items()) if (i.status === 'failed' && i.id === listWrite([i], list.id, t.kind, t.id)?.id) outbox.discard(i.id);
  const path = `/api/v1/me/lists/${list.id}/titles/${t.kind}/${t.id}`;
  const meta = { list: list.id, tmdb_kind: t.kind, tmdb_id: t.id, title: t.title, poster: t.poster ?? null, release_date: t.release_date ?? null };
  const put = (label: string, at?: number) => ({ kind: 'list' as const, method: 'PUT' as const, path, body: at ? { position: at } : {}, label, meta: { ...meta, on: true, position: at ?? null } });
  const name = t.title ?? 'title';
  if (on) {
    enqueue(put(`Add ${name} to ${list.name}`, position));
    announce(`Added to ${list.name}`);
    return;
  }
  const item = enqueue({ kind: 'list', method: 'DELETE', path, label: `Remove ${name} from ${list.name}`, meta: { ...meta, on: false } });
  undo.offer(`Removed ${t.title ?? 'it'} from ${list.name}`, item, () => [put(`Undo: ${name}`, position)]);
  announce(`Removed from ${list.name}. Undo is available.`);
}

/** Opens the sheet that puts a title in your lists. */
export function openAddToList(t: Target) {
  router.push({ pathname: '/add-to-list', params: { kind: t.kind, id: t.id, title: t.title ?? '', poster: t.poster ?? '' } });
}

/** Adds a title to the watchlist or takes it off (queued; both are idempotent). */
export function setWatchlist(t: Target, on: boolean) {
  // A new choice replaces one the server refused.
  for (const i of outbox.items()) if (i.kind === 'watchlist' && i.status === 'failed' && i.meta?.kind === t.kind && i.meta?.id === t.id) outbox.discard(i.id);
  const before = stateBefore(t.kind, t.id);
  const item = enqueue({
    kind: 'watchlist',
    method: on ? 'PUT' : 'DELETE',
    path: `/api/v1/me/watchlist/${t.kind}/${t.id}`,
    body: on ? {} : undefined,
    label: `${on ? 'Add' : 'Remove'} ${t.title ?? 'title'} ${on ? 'to' : 'from'} the watchlist`,
    meta: { kind: t.kind, id: t.id, on },
  });
  undo.offer(on ? `Added ${t.title ?? 'it'} to your watchlist` : `Removed ${t.title ?? 'it'} from your watchlist`, item, () => [unlist(t, on, before)]);
  announce(`${on ? 'Added to your watchlist' : 'Removed from your watchlist'}. Undo is available.`);
}

/** After a watch was deleted: Undo logs the same facts again, at the same place in the diary. */
export function offerRelog(text: string, w: components['schemas']['WatchEntry'], title?: string, poster?: string | null) {
  const body = relogInput(w, Crypto.randomUUID());
  const label = `${title || 'Title'}${w.season_number != null ? ` ${episodeCode(w.season_number, w.episode_number)}` : ''}`;
  undo.offer(text, null, () => [
    {
      kind: 'watch',
      method: 'POST',
      path: '/api/v1/me/watches',
      body,
      label: `Undo: ${label}`,
      meta: { title, poster, ended_at: body.ended_at, rating: body.rating, tmdb_kind: w.tmdb_kind, tmdb_id: w.tmdb_id, season: w.season_number, episode: w.episode_number, runtime: w.runtime_minutes_used, relog: true },
    },
  ]);
  announce(`${text}. Undo is available.`);
}
