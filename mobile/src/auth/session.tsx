import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import * as SecureStore from 'expo-secure-store';
import { createContext, type PropsWithChildren, use, useEffect, useMemo, useSyncExternalStore } from 'react';
import { AppState, type NativeEventSubscription } from 'react-native';

import { apiRequest, makeApi, makeApiFetch, SessionEndedError } from '@/api/client';
import type { components } from '@/api/schema';
import { Endpoint } from '@/net/endpoint';
import { ensureLocalNetworkAccess } from '@/net/local-network';

import { verifyHomeServer } from './probe';
import { clearUserData } from './user-data';

/** What the app keeps after signing in (in the Keychain / Keystore). */
export type StoredSession = {
  server: string;
  home: string | null;
  token: string;
  sessionId: number;
  probeKey: string;
  expiresAt: string;
  user: { id: number; username: string; role: string };
};

export type SessionState =
  | { status: 'loading' }
  | { status: 'signedOut'; notice?: string }
  | { status: 'signedIn'; session: StoredSession };

const STORE_KEY = 'metareel.session';

// --- the session store (outside React, so the API client can read the token)

let state: SessionState = { status: 'loading' };
const listeners = new Set<() => void>();
function setState(next: SessionState) {
  state = next;
  notify();
}
// A session change is applied in this order: the new state (so the home
// probe's verify() reads it through current()), then the endpoint, then the
// listeners. A listener that sends at once (the outbox flush on sign-in)
// otherwise finds no server and backs its queue off for nothing.
function notify() {
  listeners.forEach((l) => l());
}
const current = () => (state.status === 'signedIn' ? state.session : null);

export const endpoint = new Endpoint((homeUrl) => {
  const s = current();
  if (!s) return Promise.resolve(false);
  return verifyHomeServer(homeUrl, s.sessionId, s.probeKey, {
    fetch,
    nonce: () => Array.from(Crypto.getRandomBytes(16), (b) => b.toString(16).padStart(2, '0')).join(''),
  });
});

/** Sends a request to the current server with the session token (see api/client). */
export const apiFetch = makeApiFetch({
  endpoint,
  token: () => current()?.token ?? null,
  account: () => account,
  revision: () => revision,
  waitForSession,
  onUnauthorized: async (response, sent) => {
    if (checking) return checking;
    if (sent !== revision) return lastSuccess > 0;
    return startCheck(true, response);
  },
});

export const api = makeApi(apiFetch);

/** The signed-in session, or null (for code outside React). */
export const currentSession = current;
/** Who is signed in, to compare before and after an await: the token changes, this doesn't. */
export const currentAccount = () => {
  const s = current();
  return s ? `${s.server}#${s.user.id}` : undefined;
};

/** Hears every session change (sign-in, sign-out, home URL). */
export function subscribeSession(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

// Readable once the phone has been unlocked after a restart, so the
// background task (outbox, reminders, widgets) can use the session while the
// phone is locked; never copied to another phone from a backup. The default
// (only while unlocked) made a background start on a locked phone look
// signed out.
const KEYCHAIN: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

async function persist(s: StoredSession | null) {
  if (s) await SecureStore.setItemAsync(STORE_KEY, JSON.stringify(s), KEYCHAIN);
  else await SecureStore.deleteItemAsync(STORE_KEY, KEYCHAIN);
}

// Account changes invalidate queued writes. A check revision also identifies
// late 401s from requests sent before an already completed re-check.
let account = 0;
let revision = 0;
let lastSuccess = 0;
let checking: Promise<boolean> | null = null;
const gateListeners = new Set<() => void>();
const refreshFetch = makeApiFetch({
  endpoint,
  token: () => current()?.token ?? null,
  account: () => account,
  onUnauthorized: () => undefined,
});

export function useCheckingSession() {
  return useSyncExternalStore(
    (listener) => {
      gateListeners.add(listener);
      return () => gateListeners.delete(listener);
    },
    () => checking !== null,
  );
}

function ignoreEnded(err: unknown) {
  if (!(err instanceof SessionEndedError)) throw err;
}

export async function waitForSession() {
  // Let all foreground listeners run before testing the gate.
  await Promise.resolve();
  if (state.status === 'loading' && restoring) await restoring;
  if (checking) await checking;
  if (!current()) throw new SessionEndedError();
}

function adopt(s: StoredSession) {
  state = { status: 'signedIn', session: s };
  endpoint.configure(s.server, s.home);
  notify();
}

async function stored() {
  const raw = await SecureStore.getItemAsync(STORE_KEY, KEYCHAIN);
  return raw ? JSON.parse(raw) as StoredSession : null;
}

// A competing background process can return from the server just before
// its Keychain write becomes visible. Never retry with the old token.
async function adoptWinner(session: StoredSession, generation: number) {
  for (const delay of [0, 100, 400]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    const next = await stored();
    if (generation !== account) throw new SessionEndedError();
    if (!next) {
      await signOutLocally();
      throw new SessionEndedError();
    }
    if (next.server !== session.server || next.sessionId !== session.sessionId) throw new SessionEndedError();
    if (next.token !== session.token) {
      adopt(next);
      return true;
    }
  }
  return false;
}

async function refreshOnce() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const request = apiRequest('POST', '/api/v1/auth/refresh');
    const response = await refreshFetch(new Request(request, { signal: controller.signal }));
    const body: (Partial<components['schemas']['RefreshResult']> & { code?: string }) | null =
      await response.json().catch(() => null);
    return { response, body };
  } finally {
    clearTimeout(timer);
  }
}

async function checkSession(readFresh: boolean, refused?: Response): Promise<boolean> {
  const generation = account;
  try {
    if (refused && !(await refused.clone().json().catch(() => null))?.code) {
      if (generation === account) await signOutLocally('Your session ended. Sign in again.');
      throw new SessionEndedError();
    }
    if (readFresh) {
      const fresh = await stored();
      if (generation !== account) throw new SessionEndedError();
      if (!fresh || Date.parse(fresh.expiresAt) <= Date.now()) {
        if (current()) await signOutLocally();
        throw new SessionEndedError();
      }
      const previous = current();
      if (previous && (previous.sessionId !== fresh.sessionId || previous.server !== fresh.server)) {
        throw new SessionEndedError();
      }
      if (fresh.token !== previous?.token) adopt(fresh);
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const session = current();
      if (!session) throw new SessionEndedError();
      const { response, body } = await refreshOnce();
      if (generation !== account) throw new SessionEndedError();
      if (response.status === 401) {
        const notice = body?.code === 'session_expired' ? 'Your session expired. Sign in again.' : 'Your session ended. Sign in again.';
        await signOutLocally(notice);
        throw new SessionEndedError();
      }
      if (response.status === 409 && body?.code === 'token_rotated' && !attempt) {
        if (!(await adoptWinner(session, generation))) return false;
        continue;
      }
      if (!response.ok || typeof body?.rotated !== 'boolean') return false;
      if (body.rotated) {
        if (!body.token || !body.probe_key || !body.expires_at || body.session_id !== session.sessionId) return false;
        const next = { ...session, token: body.token, probeKey: body.probe_key, expiresAt: body.expires_at };
        await persist(next);
        if (generation !== account) throw new SessionEndedError();
        adopt(next);
      } else if (!readFresh) {
        // Upgrade the Keychain accessibility of older installs after verification.
        if ((await stored())?.token === session.token && generation === account) await persist(session);
      }
      lastSuccess = Date.now();
      return true;
    }
  } catch (err) {
    if (err instanceof SessionEndedError) throw err;
    // Network, server or Keychain unavailable. Keep offline data and retry on resume.
  }
  return false;
}

export function ensureSession({ force = false, background = false } = {}): Promise<boolean> {
  if (checking) return checking;
  if (!background && !current()) return Promise.reject(new SessionEndedError());
  if (!force && !background && lastSuccess && Date.now() - lastSuccess <= 300000) return Promise.resolve(true);
  return startCheck(true);
}

function startCheck(readFresh: boolean, refused?: Response) {
  if (checking) return checking;
  lastSuccess = 0;
  checking = checkSession(readFresh, refused).finally(() => {
    revision++;
    checking = null;
    gateListeners.forEach((listener) => listener());
  });
  gateListeners.forEach((listener) => listener());
  return checking;
}

let restoring: Promise<void> | null = null;
let waitingForActive: NativeEventSubscription | null = null;

/**
 * Reads the saved session (once at a time). Signed out only when there is no
 * session or it has expired: a Keychain that can't be read while the app runs
 * in the background (a locked phone) leaves the app loading, and it reads
 * again when the app comes to the front.
 */
export function restoreSession(): Promise<void> {
  restoring ??= readSession().finally(() => {
    restoring = null;
  });
  return restoring;
}

async function readSession() {
  let raw: string | null;
  try {
    raw = await SecureStore.getItemAsync(STORE_KEY, KEYCHAIN);
  } catch {
    if (AppState.currentState !== 'active') {
      retryWhenActive();
      return;
    }
    raw = null; // unreadable with the app in front: the same as none
  }
  if (state.status !== 'loading') return; // signed in meanwhile
  let s: StoredSession | null = null;
  try {
    s = raw ? (JSON.parse(raw) as StoredSession) : null;
  } catch {
    // A damaged session is the same as none.
  }
  if (s && new Date(s.expiresAt).getTime() > Date.now()) {
    state = { status: 'signedIn', session: s };
    endpoint.configure(s.server, s.home);
    const check = startCheck(false);
    notify();
    // An Android update, or an app update that targets Android 17, takes the
    // permission away from a phone that signed in before it was needed.
    if (s.home && AppState.currentState === 'active') {
      void ensureLocalNetworkAccess({ explain: false }).then((ok) => (ok ? endpoint.refresh() : undefined));
    }
    await check.catch(ignoreEnded);
    return;
  }
  setState({ status: 'signedOut' });
}

function retryWhenActive() {
  if (waitingForActive) return;
  waitingForActive = AppState.addEventListener('change', (next) => {
    if (next !== 'active') return;
    waitingForActive?.remove();
    waitingForActive = null;
    if (state.status === 'loading') void restoreSession();
  });
}

export class SignInError extends Error {}

export async function signIn(input: { server: string; home: string | null; username: string; password: string }) {
  let res: Response;
  try {
    res = await fetch(`${input.server}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      body: JSON.stringify({
        username: input.username.trim(),
        password: input.password,
        device_name: Device.modelName ?? Device.deviceName ?? 'Phone',
        remember_device: true,
      }),
    });
  } catch {
    throw new SignInError("Couldn't reach the server. Check the address and your connection.");
  }
  if (res.status === 401) throw new SignInError('Wrong username or password.');
  if (res.status === 429) throw new SignInError('Too many attempts. Wait a minute and try again.');
  if (!res.ok) throw new SignInError(`The server answered ${res.status}. Is this a metareel server?`);
  const body = (await res.json()) as {
    token: string;
    expires_at: string;
    session_id: number;
    probe_key: string;
    user: StoredSession['user'];
  };
  if (!body.token || !body.session_id || !body.probe_key) {
    throw new SignInError('This server is too old for the app. Update metareel first.');
  }
  const s: StoredSession = {
    server: input.server,
    home: input.home,
    token: body.token,
    sessionId: body.session_id,
    probeKey: body.probe_key,
    expiresAt: body.expires_at,
    user: body.user,
  };
  await persist(s);
  account++;
  lastSuccess = Date.now();
  state = { status: 'signedIn', session: s };
  if (s.home) await ensureLocalNetworkAccess();
  endpoint.configure(s.server, s.home);
  notify();
}

/** Changes (or clears) the home-network address of the signed-in session. */
export async function setHomeURL(home: string | null) {
  const s = current();
  if (!s) return;
  if (home) await ensureLocalNetworkAccess();
  await waitForSession();
  const active = current();
  if (!active || active.sessionId !== s.sessionId || active.server !== s.server) return;
  const next = { ...active, home };
  await persist(next);
  state = { status: 'signedIn', session: next };
  endpoint.configure(next.server, next.home);
  notify();
}

async function signOutLocally(notice?: string) {
  if (state.status !== 'signedIn') return;
  account++;
  lastSuccess = 0;
  state = { status: 'signedOut', notice };
  endpoint.configure(null, null);
  notify();
  await Promise.allSettled([persist(null), clearUserData()]);
}

/** Ends the session on the server (best effort) and forgets it here. */
export async function signOut() {
  if (current()) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 3000);
    await api.POST('/api/v1/auth/logout', { signal: ctrl.signal }).catch(() => undefined);
    clearTimeout(t);
  }
  await signOutLocally();
}

// --- React access

const SessionContext = createContext<SessionState>({ status: 'loading' });

export function SessionProvider({ children }: PropsWithChildren) {
  const value = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
  useEffect(() => {
    if (state.status === 'loading') void restoreSession();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active' && current()) void ensureSession().catch(ignoreEnded);
    });
    return () => sub.remove();
  }, []);
  return <SessionContext value={value}>{children}</SessionContext>;
}

export function useSession(): SessionState {
  return use(SessionContext);
}

/** The signed-in session; only for screens behind the sign-in guard. */
export function useSignedIn(): StoredSession {
  const s = useSession();
  return useMemo(() => {
    if (s.status !== 'signedIn') throw new Error('useSignedIn outside the signed-in screens');
    return s.session;
  }, [s]);
}
