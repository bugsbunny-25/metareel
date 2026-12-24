import Storage from 'expo-sqlite/kv-store';

import { stopNowShowing } from '@/nowshowing';
import { clearQueryCache } from '@/query/client';

// What this phone keeps about the signed-in account, so sign-out can forget
// it and the next account starts clean. New per-user storage registers its
// key (or key prefix) here and imports it from here, so it can't be missed.
//
// Kept elsewhere on purpose:
// - the outbox: dropped when a *different* account signs in (offline/index.ts),
//   so the same user signing back in still gets their queued writes sent;
// - episode reminders and widgets: cleared by their own session listeners
//   (notifications/reminders.ts, widgets/sync.ts);
// - device-level choices (theme, chart scope, tab segments): not per account.

/** The nearby-cinemas list (it carries `your_watches`). */
export const NEARBY_CACHE_KEY = 'nearby.cache';
/** Half-filled log sheets: `draft:<kind>:<id>:<season>:<episode>`. */
export const DRAFT_KEY_PREFIX = 'draft:';
/** This phone's push registration on the signed-in account (its device id there). */
export const PUSH_DEVICE_KEY = 'push.device_id';
/** How often "Tick them too" was let pass, per show (data/ahead.ts). */
export const AHEAD_KEY = 'ahead.passed';
/** Where first-run setup was left (data/setup.ts). */
export const SETUP_KEY = 'setup.saved';

const USER_KEYS = [NEARBY_CACHE_KEY, PUSH_DEVICE_KEY, AHEAD_KEY, SETUP_KEY];
const USER_KEY_PREFIXES = [DRAFT_KEY_PREFIX];

function removeUserKeys() {
  let keys: string[];
  try {
    keys = Storage.getAllKeysSync();
  } catch {
    keys = [...USER_KEYS];
  }
  for (const k of keys) {
    if (!USER_KEYS.includes(k) && !USER_KEY_PREFIXES.some((p) => k.startsWith(p))) continue;
    try {
      Storage.removeItemSync(k);
    } catch {
      // Best effort: one stuck key doesn't stop the rest.
    }
  }
}

/**
 * Forgets the signed-out account's data on this phone: cached responses,
 * "Now showing" (and its Live Activity / ongoing notification), the nearby
 * cinemas cache, log drafts and the push registration's device id. Never throws.
 */
export async function clearUserData() {
  removeUserKeys();
  await Promise.allSettled([clearQueryCache(), stopNowShowing()]);
}
