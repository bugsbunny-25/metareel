import type { AppStateStatus } from 'react-native';

const mockLocalNetwork = jest.fn(async () => true);
const mockStore = { getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() };
jest.mock('expo-secure-store', () => ({ ...mockStore, AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'afterFirstUnlockThisDeviceOnly' }));
jest.mock('expo-crypto', () => ({ getRandomBytes: () => new Uint8Array(16) }));
jest.mock('expo-device', () => ({ modelName: 'Test' }));
jest.mock('@/net/local-network', () => ({ ensureLocalNetworkAccess: mockLocalNetwork }));
jest.mock('@/auth/user-data', () => ({ clearUserData: jest.fn() }));

const saved = JSON.stringify({
  server: 'https://metareel.test',
  home: null,
  token: 't',
  sessionId: 1,
  probeKey: 'k',
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  user: { id: 1, username: 'tester', role: 'user' },
});

let appState: AppStateStatus = 'active';
let onChange: ((s: AppStateStatus) => void) | null = null;

beforeEach(() => {
  jest.resetModules();
  jest.clearAllMocks();
  mockStore.getItemAsync.mockReset().mockResolvedValue(saved);
  mockStore.setItemAsync.mockResolvedValue(undefined);
  onChange = null;
});

// A fresh session module (its state starts at loading) with AppState faked.
function load() {
  const { AppState } = jest.requireActual<typeof import('react-native')>('react-native');
  Object.defineProperty(AppState, 'currentState', { get: () => appState, configurable: true });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_t, l) => {
    onChange = l as (s: AppStateStatus) => void;
    return { remove: () => (onChange = null) };
  });
  const session = jest.requireActual<typeof import('@/auth/session')>('@/auth/session');
  global.fetch = jest.fn(async () => reply(200, { rotated: false })) as typeof fetch;
  return session;
}

test('a locked Keychain in the background is not a sign-out: it reads again in front', async () => {
  appState = 'background';
  mockStore.getItemAsync.mockRejectedValueOnce(new Error('errSecInteractionNotAllowed')).mockResolvedValueOnce(saved);
  const session = load();
  await session.restoreSession();
  expect(session.currentSession()).toBeNull();
  expect(onChange).not.toBeNull();

  appState = 'active';
  onChange!('active');
  await session.restoreSession();
  expect(session.currentSession()?.user.username).toBe('tester');
  // Saved again with access after the first unlock, for older sessions.
  expect(mockStore.setItemAsync).toHaveBeenCalledWith('metareel.session', saved, { keychainAccessible: 'afterFirstUnlockThisDeviceOnly' });
});

test('no saved session signs out', async () => {
  appState = 'active';
  mockStore.getItemAsync.mockResolvedValueOnce(null);
  const session = load();
  const seen: string[] = [];
  session.subscribeSession(() => seen.push('change'));
  await session.restoreSession();
  expect(session.currentSession()).toBeNull();
  expect(seen).toEqual(['change']);
});

test('an unreadable Keychain with the app in front signs out instead of loading forever', async () => {
  appState = 'active';
  mockStore.getItemAsync.mockRejectedValueOnce(new Error('broken'));
  const session = load();
  const seen: string[] = [];
  session.subscribeSession(() => seen.push('change'));
  await session.restoreSession();
  expect(seen).toEqual(['change']);
  expect(onChange).toBeNull();
});

// A listener that sends at once (the outbox flush on sign-in) must find the
// server already configured, or its queue backs off for nothing.
test('restore configures the endpoint before telling listeners', async () => {
  appState = 'active';
  mockStore.getItemAsync.mockResolvedValueOnce(saved);
  const session = load();
  const seen: (string | null)[] = [];
  session.subscribeSession(() => seen.push(session.endpoint.getState().publicUrl));
  await session.restoreSession();
  expect(seen).toEqual(['https://metareel.test']);
});

test('sign-in and a home URL change configure the endpoint before telling listeners', async () => {
  appState = 'active';
  mockStore.getItemAsync.mockResolvedValueOnce(null);
  const session = load();
  await session.restoreSession();
  global.fetch = jest.fn(
    async () =>
      new Response(
        JSON.stringify({
          token: 't2',
          expires_at: new Date(Date.now() + 86_400_000).toISOString(),
          session_id: 2,
          probe_key: 'k2',
          user: { id: 1, username: 'tester', role: 'user' },
        }),
        { status: 200 },
      ),
  ) as typeof fetch;
  const seen: { url: string | null; home: string | null; user: string | null }[] = [];
  session.subscribeSession(() => {
    const e = session.endpoint.getState();
    seen.push({ url: e.publicUrl, home: e.homeUrl, user: session.currentSession()?.user.username ?? null });
  });
  await session.signIn({ server: 'https://metareel.test', home: 'http://192.168.1.2:8080', username: 'tester', password: 'pw' });
  expect(seen).toEqual([{ url: 'https://metareel.test', home: 'http://192.168.1.2:8080', user: 'tester' }]);

  seen.length = 0;
  await session.setHomeURL(null);
  expect(seen).toEqual([{ url: 'https://metareel.test', home: null, user: 'tester' }]);
});

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status });
}

const rotated = { rotated: true, session_id: 1, token: 'new', probe_key: 'new-key', expires_at: '2099-01-01T00:00:00Z' };

test('cold start gates requests, shares refresh and saves the rotated credentials together', async () => {
  let release!: (response: Response) => void;
  const network = jest.fn().mockReturnValueOnce(new Promise<Response>((resolve) => { release = resolve; }))
    .mockResolvedValueOnce(reply(200, {}));
  const session = load();
  global.fetch = network;
  const restoring = session.restoreSession();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const checking = session.ensureSession();
  expect(session.ensureSession({ force: true })).toBe(checking);
  const pending = session.api.GET('/api/v1/auth/me');
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(network).toHaveBeenCalledTimes(1);
  release(reply(200, rotated));
  await Promise.all([restoring, pending, checking]);
  expect(mockStore.setItemAsync).toHaveBeenCalledTimes(1);
  expect(JSON.parse(mockStore.setItemAsync.mock.calls[0][1])).toMatchObject({ token: 'new', probeKey: 'new-key', expiresAt: rotated.expires_at });
  expect(network.mock.calls[1][1].headers.get('Authorization')).toBe('Bearer new');
});

test('409 adopts the Keychain winner and retries once', async () => {
  mockStore.getItemAsync.mockResolvedValueOnce(saved).mockResolvedValue(JSON.stringify({ ...JSON.parse(saved), token: 'winner' }));
  const network = jest.fn().mockResolvedValueOnce(reply(409, { code: 'token_rotated' })).mockResolvedValueOnce(reply(200, { rotated: false }));
  const session = load();
  global.fetch = network;
  await session.restoreSession();
  expect(session.currentSession()?.token).toBe('winner');
  expect(network.mock.calls[1][1].headers.get('Authorization')).toBe('Bearer winner');
});

test.each([0, 429, 503])('temporary failure %i keeps offline access and retries', async (status) => {
  const network = jest.fn();
  if (status) network.mockResolvedValueOnce(reply(status, {}));
  else network.mockRejectedValueOnce(new Error('offline'));
  const session = load();
  global.fetch = network.mockResolvedValueOnce(reply(200, { rotated: false }));
  await session.restoreSession();
  expect(session.currentSession()?.token).toBe('t');
  await expect(session.ensureSession()).resolves.toBe(true);
  expect(network).toHaveBeenCalledTimes(2);
});

test.each([200, 401])('a burst of 401s shares one check (%i) and replays at most once', async (status) => {
  const session = load();
  await session.restoreSession();
  let checks = 0;
  let reads = 0;
  global.fetch = jest.fn(async (url: RequestInfo | URL) => {
    if (String(url).endsWith('/refresh')) {
      checks++;
      return reply(status, status === 200 ? rotated : { code: 'session_revoked' });
    }
    reads++;
    return reads <= 4 ? reply(401, { code: 'invalid_token' }) : reply(200, {});
  }) as typeof fetch;
  const results = await Promise.allSettled(Array.from({ length: 4 }, () => session.api.GET('/api/v1/auth/me')));
  expect(checks).toBe(1);
  expect(reads).toBe(status === 200 ? 8 : 4);
  if (status === 401) {
    expect(session.currentSession()).toBeNull();
    expect(mockStore.deleteItemAsync).toHaveBeenCalledTimes(1);
    expect(results.every((r) => r.status === 'rejected' && r.reason.message.includes('session ended'))).toBe(true);
  } else {
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
  }
});

test('background runs re-read storage even after a recent check and stop after sign-out', async () => {
  const session = load();
  await session.restoreSession();
  await session.ensureSession();
  expect(global.fetch).toHaveBeenCalledTimes(1);
  await session.ensureSession({ background: true });
  expect(global.fetch).toHaveBeenCalledTimes(2);
  mockStore.getItemAsync.mockResolvedValueOnce(null);
  await expect(session.ensureSession({ background: true })).rejects.toThrow('session ended');
  expect(session.currentSession()).toBeNull();
  expect(global.fetch).toHaveBeenCalledTimes(2);
});

test('cold-start revocation rejects waiting reads without sending them', async () => {
  const session = load();
  global.fetch = jest.fn().mockResolvedValue(reply(401, { code: 'session_expired' }));
  const restoring = session.restoreSession();
  await expect(session.api.GET('/api/v1/auth/me')).rejects.toThrow('session ended');
  await restoring;
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(session.currentSession()).toBeNull();
});

// Updating to a build that targets Android 17 drops the permission for a
// phone that signed in earlier; without asking, home would never be used again.
test('restore asks for local network access only with a home address and the app in front', async () => {
  const withHome = JSON.stringify({ ...JSON.parse(saved), home: 'http://home.test:5080' });
  const restore = async (value: string, as: AppStateStatus) => {
    jest.resetModules();
    mockLocalNetwork.mockClear();
    appState = as;
    mockStore.getItemAsync.mockResolvedValue(value);
    await load().restoreSession();
    return mockLocalNetwork.mock.calls.length;
  };
  expect(await restore(withHome, 'active')).toBe(1);
  expect(await restore(withHome, 'background')).toBe(0);
  expect(await restore(saved, 'active')).toBe(0);
});
