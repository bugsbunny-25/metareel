import { useOutbox } from '@/offline';

import { useShowQueue } from './queries';
import { useLibrary } from './scope';
import { titleState, type TitleState } from './title-state';

/** titleState for any title in a list, from your library, the show queue and the outbox. */
export function useTitleStates(): (kind: 'movie' | 'tv', id: string) => TitleState {
  const library = useLibrary().data;
  const shows = useShowQueue().data?.shows;
  const items = useOutbox();
  const progress = new Map((shows ?? []).map((s) => [s?.tmdb_id, s]));
  return (kind, id) => titleState(kind, id, library?.get(`${kind}:${id}`), items, kind === 'tv' ? progress.get(id) : null);
}
