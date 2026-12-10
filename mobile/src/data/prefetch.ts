import { queryClient } from '@/query/client';

import { titleOverviewQuery } from './queries';

/**
 * Title prefetch on press-in. Putting a finger on a title tile or row starts its overview
 * (the public /titles/tmdb/{kind}/{id}, the part of the page that can wait on TMDB) after
 * PRESS_PREFETCH_DELAY, so it is under way by the time the screen opens. The delay is there
 * because press-in also fires when a scroll starts: the scroll takes the touch, press-out
 * comes at once and cancels the timer, so scrolling a rail prefetches nothing. A tap's
 * press-out is held back by Pressable (it keeps the pressed look a moment), so a tap gets
 * there first. Only the overview: it is public, and fresh data (staleTime) isn't fetched again.
 */
export const PRESS_PREFETCH_DELAY = 100;

type Kind = 'movie' | 'tv';

let pending: ReturnType<typeof setTimeout> | undefined;

/** The country the title screens ask for (usePreferences), from the cache. */
function country() {
  const prefs = queryClient.getQueryData<{
    preferences?: { country?: string };
  }>(['preferences']);
  return prefs?.preferences?.country;
}

/** Fetch kind/id's overview into the cache unless it is already fresh. */
export function prefetchTitle(kind: Kind, id: string) {
  void queryClient.prefetchQuery(titleOverviewQuery(kind, id, country()));
}

/** Handlers for a pressable that opens kind/id (spread them on it). Nothing for a missing id. */
export function pressPrefetch(kind: string | null | undefined, id: string | null | undefined, delay = PRESS_PREFETCH_DELAY) {
  if (!id || (kind !== 'movie' && kind !== 'tv')) return {};
  return {
    onPressIn: () => {
      clearTimeout(pending);
      pending = setTimeout(() => {
        pending = undefined;
        prefetchTitle(kind, id);
      }, delay);
    },
    onPressOut: () => {
      clearTimeout(pending);
      pending = undefined;
    },
  };
}
