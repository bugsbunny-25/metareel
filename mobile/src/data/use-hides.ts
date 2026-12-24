import { unwrap } from '@/api/client';
import { api } from '@/auth/session';
import { queryClient } from '@/query/client';

import { usePreferences } from './queries';
import { HIDE_ALL, type Hides, hidesFrom, type SpoilerPrefs } from './spoilers';

/** What episodes may show, as this account has it (data/spoilers.ts has the rule). */
export function useHides(): Hides {
  return hidesFrom(usePreferences().data as SpoilerPrefs | undefined);
}

/** The same outside React: reminders, widgets and Siri, which also run in the background. */
export async function readHides(): Promise<Hides> {
  try {
    const r = await queryClient.fetchQuery({
      queryKey: ['preferences'],
      staleTime: 30_000,
      queryFn: async ({ signal }) => unwrap(await api.GET('/api/v1/me/preferences', { signal })),
    });
    return hidesFrom((r.preferences ?? {}) as SpoilerPrefs);
  } catch {
    // Offline: what was last read, else hide everything.
    const kept = queryClient.getQueryData<{ preferences?: SpoilerPrefs }>(['preferences']);
    return kept ? hidesFrom(kept.preferences ?? {}) : HIDE_ALL;
  }
}
