// Signing out forgets the account's data on this phone, so the next account
// doesn't see it: cached responses, "Now showing", nearby cinemas, log drafts,
// the push registration's device id.
const mockKV = new Map<string, string>();
jest.mock('expo-sqlite/kv-store', () => ({
  __esModule: true,
  default: {
    getAllKeysSync: () => [...mockKV.keys()],
    removeItemSync: (k: string) => mockKV.delete(k),
    getItemSync: (k: string) => mockKV.get(k) ?? null,
    setItemSync: (k: string, v: string) => void mockKV.set(k, v),
  },
}));
const mockStore = { getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() };
jest.mock('expo-secure-store', () => ({ ...mockStore, AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'afterFirstUnlockThisDeviceOnly' }));
jest.mock('expo-crypto', () => ({ getRandomBytes: () => new Uint8Array(16) }));
jest.mock('expo-device', () => ({ modelName: 'Test' }));
jest.mock('@/net/local-network', () => ({ ensureLocalNetworkAccess: jest.fn() }));
jest.mock('@/query/client', () => ({ clearQueryCache: jest.fn(async () => {}) }));
jest.mock('@/nowshowing', () => ({ stopNowShowing: jest.fn(async () => {}) }));

const saved = JSON.stringify({
  server: 'https://metareel.test',
  home: null,
  token: 't',
  sessionId: 1,
  probeKey: 'k',
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  user: { id: 1, username: 'tester', role: 'user' },
});

function fill() {
  mockKV.clear();
  for (const k of ['nearby.cache', 'push.device_id', 'draft:movie:12::', 'draft:tv:9:1:2', 'theme.preference', 'chart.scope', 'outbox.owner']) mockKV.set(k, 'x');
}

let stopNowShowing: jest.Mock;
let clearQueryCache: jest.Mock;

// A fresh session module (its state starts at loading), signed in.
async function signedIn() {
  jest.resetModules();
  stopNowShowing = jest.requireMock<{ stopNowShowing: jest.Mock }>('@/nowshowing').stopNowShowing;
  clearQueryCache = jest.requireMock<{ clearQueryCache: jest.Mock }>('@/query/client').clearQueryCache;
  const session = jest.requireActual<typeof import('@/auth/session')>('@/auth/session');
  mockStore.getItemAsync.mockResolvedValueOnce(saved);
  await session.restoreSession();
  expect(session.currentSession()).not.toBeNull();
  return session;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockStore.setItemAsync.mockResolvedValue(undefined);
  mockStore.deleteItemAsync.mockResolvedValue(undefined);
  global.fetch = jest.fn(async () => new Response(null, { status: 204 })) as typeof fetch;
  fill();
});

test('sign-out clears the query cache, "Now showing", nearby cinemas and drafts, and keeps device settings', async () => {
  const session = await signedIn();
  await session.signOut();
  expect(session.currentSession()).toBeNull();
  expect(clearQueryCache).toHaveBeenCalledTimes(1);
  expect(stopNowShowing).toHaveBeenCalledTimes(1);
  expect([...mockKV.keys()].sort()).toEqual(['chart.scope', 'outbox.owner', 'theme.preference']);
  expect(mockStore.deleteItemAsync).toHaveBeenCalledWith('metareel.session', expect.anything());
});

test('a session that ends on the server (401) clears the same data', async () => {
  const session = await signedIn();
  // The API client keeps the fetch it was made with: change what it answers.
  jest.mocked(global.fetch).mockResolvedValue(new Response('{}', { status: 401 }));
  await session.api.GET('/api/v1/me/preferences').catch(() => undefined);
  await new Promise((r) => setImmediate(r));
  expect(session.currentSession()).toBeNull();
  expect(stopNowShowing).toHaveBeenCalledTimes(1);
  expect(mockKV.has('nearby.cache')).toBe(false);
  expect(mockKV.has('draft:tv:9:1:2')).toBe(false);
});

test('one failing cleanup does not stop the others', async () => {
  const session = await signedIn();
  stopNowShowing.mockRejectedValueOnce(new Error('no widgets module'));
  await expect(session.signOut()).resolves.toBeUndefined();
  expect(clearQueryCache).toHaveBeenCalledTimes(1);
  expect(mockKV.has('nearby.cache')).toBe(false);
});
