import { router, useIsFocused } from 'expo-router';
import { useEffect } from 'react';

import { useSignedIn } from '@/auth/session';

import { usePreferences } from './queries';
import { useLibrary } from './scope';
import { opensItself, savedSetup } from './setup';

/** The account setup was opened for since the app started: closing it isn't an invitation to open it again. */
let openedFor: string | null = null;

/** Opens setup from Tonight, once, for an account with nothing in it that hasn't been through it on any device. */
export function useFirstSetup() {
  const session = useSignedIn();
  const account = `${session.server}#${session.user.id}`;
  const prefs = usePreferences();
  const library = useLibrary();
  const focused = useIsFocused();
  // Only from what the server says now: what is kept on the phone may be from before setup was finished elsewhere.
  const known = prefs.isSuccess && library.isSuccess && prefs.fetchStatus === 'idle' && library.fetchStatus === 'idle';
  const open = focused && known && opensItself({ done: prefs.data.setup_done === true, empty: library.data.size === 0, saved: savedSetup() });
  useEffect(() => {
    if (!open || openedFor === account) return;
    openedFor = account;
    router.push('/setup');
  }, [open, account]);
}
