type Query = { isPending: boolean; fetchStatus: string };

/**
 * A detail page's wide artwork: the catalogue's, else what /me/titles stored
 * for a title that never charted. Undefined while either may still bring it,
 * null when there is none (or no connection to ask with).
 */
export function heroArt(
  overview: Query & { data?: { metadata?: { backdrop_path?: string | null } } },
  stored: string | null | undefined,
  mine: Query,
): string | null | undefined {
  const waiting = (q: Query) => q.isPending && q.fetchStatus !== 'paused';
  return overview.data?.metadata?.backdrop_path || stored || (waiting(overview) || waiting(mine) ? undefined : null);
}
