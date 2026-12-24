import { type Href, router } from 'expo-router';

import { useTitleStates } from '@/data/use-title-state';
import { offersWatchlist } from '@/data/title-state';
import { openAddToList, openLog, setInList, setWatchlist } from '@/lib/actions';
import { selectionHaptic } from '@/lib/haptics';

import type { IconName } from './Icon';

export type MenuTarget = { kind: 'movie' | 'tv'; id: string; title: string; poster?: string | null };
/** The list a title is pressed in, for taking it out. */
export type FromList = { id: number; name: string; position: number };
type Action = { key: string; label: string; icon: IconName; sf: 'bookmark' | 'bookmark.slash' | 'text.badge.plus' | 'checkmark.circle' | 'minus.circle'; onPress: () => void };

/** What a long press on a poster offers: the watchlist, your lists, and Log for a film. */
export function useTitleActions(): (t: MenuTarget, from?: FromList) => Action[] {
  const stateOf = useTitleStates();
  return (t, from) => {
    const s = stateOf(t.kind, t.id);
    const actions: Action[] = [];
    if (offersWatchlist(s) || s.watched) {
      actions.push({
        key: 'watchlist',
        label: s.onWatchlist ? 'Remove from watchlist' : s.watched ? 'Add to watchlist to see again' : 'Add to watchlist',
        icon: s.onWatchlist ? 'bookmark-fill' : 'bookmark',
        sf: s.onWatchlist ? 'bookmark.slash' : 'bookmark',
        onPress: () => {
          selectionHaptic();
          setWatchlist(t, !s.onWatchlist);
        },
      });
    }
    actions.push({ key: 'list', label: 'Add to a list', icon: 'list', sf: 'text.badge.plus', onPress: () => openAddToList(t) });
    if (t.kind === 'movie') actions.push({ key: 'log', label: s.watched ? 'Log again' : 'Log', icon: 'check', sf: 'checkmark.circle', onPress: () => openLog(t) });
    if (from) actions.push({ key: 'remove', label: `Remove from ${from.name}`, icon: 'close', sf: 'minus.circle', onPress: () => setInList(from, t, false, from.position) });
    return actions;
  };
}

/** The same actions as a sheet, where the system has no menu for a long press. */
export function openTitleMenu(t: MenuTarget, from?: FromList) {
  selectionHaptic();
  const href: Href = {
    pathname: '/title-menu',
    params: { kind: t.kind, id: t.id, title: t.title, poster: t.poster ?? '', ...(from ? { list: String(from.id), listName: from.name, position: String(from.position) } : {}) },
  };
  router.push(href);
}
