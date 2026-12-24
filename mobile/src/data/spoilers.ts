// What an episode may show before you've seen it (docs/design/app-spec.html, Episode with spoilers
// hidden). The one place for the rule in this app; the web's is app/src/lib/spoilers.js. The hook is in use-hides.ts. Both
// switches are account preferences: hide_spoilers is on unless turned off, hide_episode_names is off
// unless turned on. Until they are known, both count as on.

export type Hides = { details: boolean; names: boolean };
export type SpoilerPrefs = { hide_spoilers?: boolean; hide_episode_names?: boolean };
type Ep = { episode_number?: number | null; name?: string | null; watch_count?: number };

export const HIDE_ALL: Hides = { details: true, names: true };

export const hidesFrom = (p: SpoilerPrefs | undefined): Hides => (p ? { details: p.hide_spoilers !== false, names: p.hide_episode_names === true } : HIDE_ALL);

/** Ever watched means never hidden, also when you watch it again. */
const seen = (e: Ep) => (e.watch_count ?? 0) > 0;

/** Whether the picture, description and guest stars of an episode stay hidden. */
export const detailsHidden = (e: Ep, h: Hides) => h.details && !seen(e);

/** The episode's name, or "Episode 4" while names are hidden or when it has none. */
export function episodeName(e: Ep, h: Hides): string {
  const n = `Episode ${e.episode_number ?? ''}`.trim();
  return h.names && !seen(e) ? n : e.name || n;
}

/** For a line that already has the episode's code: its name, or nothing while names are hidden. */
export const nameAfterCode = (e: Ep, h: Hides): string => (h.names && !seen(e) ? '' : (e.name ?? ''));
