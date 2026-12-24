type Episode = { season_number?: number; episode_number?: number; air_date?: string | null; watch_count?: number };

/** seen: watched, or ticked and on its way; next: the one to watch now; aired; ahead: not out yet (or no date). */
export type Square = 'seen' | 'next' | 'aired' | 'ahead';

/** One square per episode of a season, in order. */
export function seasonSquares(episodes: Episode[], { today, ticked, next }: { today: string; ticked: (e: Episode) => boolean; next?: Episode }): Square[] {
  return episodes.map((e) => {
    if ((e.watch_count ?? 0) > 0 || ticked(e)) return 'seen';
    if (next && e.season_number === next.season_number && e.episode_number === next.episode_number) return 'next';
    return e.air_date && e.air_date <= today ? 'aired' : 'ahead';
  });
}

export const SQUARE = 14;
const GAP = 4.5;
const PITCH = SQUARE + GAP;

/** How many squares fit on a line of this width, and how tall that many episodes are. */
export const perLine = (width: number) => Math.max(1, Math.floor((width + GAP) / PITCH));
export const mapHeight = (n: number, columns: number) => Math.max(1, Math.ceil(n / columns)) * PITCH - GAP;

/** One SVG path with a rounded square at each index, inset so its stroke stays inside. */
export function squaresPath(at: number[], columns: number, inset: number): string {
  const s = SQUARE - inset * 2;
  const r = 3 - inset / 2;
  const side = s - r * 2;
  return at
    .map((i) => {
      const x = (i % columns) * PITCH + inset;
      const y = Math.floor(i / columns) * PITCH + inset;
      return `M${x + r} ${y}h${side}a${r} ${r} 0 0 1 ${r} ${r}v${side}a${r} ${r} 0 0 1 ${-r} ${r}h${-side}a${r} ${r} 0 0 1 ${-r} ${-r}v${-side}a${r} ${r} 0 0 1 ${r} ${-r}z`;
    })
    .join('');
}
