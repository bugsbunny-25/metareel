import type { Action } from '@/assistant/native';
import { nextText, pickText, shortcutsOf, snapshotOf } from '@/assistant/words';

let mockOwner: string | null = 'https://a#1';
let mockAccount: string | null = 'https://a#1';
let mockQueued: object[] = [];
let mockWaiting: Action[] = [];
const mockOrder: string[] = [];
const mockEnqueue = jest.fn((op: { kind: string }) => {
  mockOrder.push(`queue ${op.kind}`);
  return 1;
});
const mockPush = jest.fn();
const mockPublish = jest.fn();
const mockGet = jest.fn();
const mockListeners: (() => void)[] = [];
jest.mock('@/offline', () => ({ outbox: { items: () => mockQueued }, outboxOwner: () => mockOwner, enqueue: (op: { kind: string }) => mockEnqueue(op), episodeQueued: jest.requireActual<typeof import('@/offline/settle')>('@/offline/settle').episodeQueued }));
jest.mock('expo-router', () => ({ router: { push: (h: unknown) => mockPush(h) } }));
jest.mock('@/auth/session', () => ({ api: { GET: (p: string) => mockGet(p) }, currentAccount: () => mockAccount, subscribeSession: (l: () => void) => mockListeners.push(l) }));
jest.mock('@/query/client', () => {
  const { QueryClient } = jest.requireActual<typeof import('@tanstack/react-query')>('@tanstack/react-query');
  return { queryClient: new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } }) };
});
jest.mock('@/assistant/native', () => ({
  pendingActions: () => Promise.resolve(mockWaiting),
  removeAction: (id: string) => {
    mockOrder.push(`remove ${id}`);
    return Promise.resolve();
  },
  publishSnapshot: (s: unknown) => {
    mockPublish(s);
    return Promise.resolve();
  },
}));

const { runAction, takeActions } = jest.requireActual<typeof import('@/assistant/intents')>('@/assistant/intents');
const { refreshAssistant } = jest.requireActual<typeof import('@/assistant/sync')>('@/assistant/sync');

const TODAY = '2026-12-10';
const show = (id: string, title: string, o: object = {}) => ({ tmdb_id: id, title, stage: 'watching', watched_episodes: 3, last_watched_at: `2026-12-0${id} 20:00:00`, next_episode: { season_number: 1, episode_number: 4, name: 'The Reveal', air_date: '2026-01-01' }, ...o });
const base = { owner: 'https://a#1', at: 5, today: TODAY, hides: { details: true, names: false }, shows: [] as object[], watchlist: [] as object[], lists: [] };
const snap = (o: object) => snapshotOf({ ...base, ...o } as Parameters<typeof snapshotOf>[0]);

describe('what the assistants say', () => {
  it('reads the next episodes, the show watched last first', () => {
    const s = snap({ shows: [show('1', 'MobLand'), show('3', 'The Pitt'), show('2', 'Slow Horses'), show('4', 'Not out', { next_episode: { season_number: 1, episode_number: 1, air_date: '2026-12-11' } })] });
    expect(s.next).toBe('The Pitt, season 1 episode 4. Then Slow Horses and MobLand.');
    expect(s.shows.map((x) => x.title)).toEqual(['The Pitt', 'Slow Horses', 'MobLand']);
    expect(s.shows[0]).toMatchObject({ season: 1, episode: 4, subtitle: 'S01 E04 · The Reveal' });
  });
  it('never names an episode while names are hidden', () => {
    const s = snap({ shows: [show('1', 'A')], hides: { details: true, names: true } });
    expect(JSON.stringify(s)).not.toContain('The Reveal');
  });
  it('gives tonight’s pick with its reason', () => {
    expect(pickText({ kind: 'movie', id: '1', key: 'movie:1', title: 'Project Hail Mary', runtime: 157, service: 'Prime Video', why: 'watchlist' } as unknown as Parameters<typeof pickText>[0])).toBe('Project Hail Mary, 2h 37m, on Prime Video. It’s on your watchlist.');
  });
  it('says so when there is nothing', () => {
    expect([nextText([]), pickText(undefined)]).toEqual(['Nothing is waiting. You’re up to date.', 'Nothing to pick from yet. Follow a show or put a film on your watchlist.']);
  });
  it('puts the next episode under the icon, or leaves it out', () => {
    expect(shortcutsOf(snap({ shows: [show('1', 'A')] }))[0]).toMatchObject({ label: 'Next: A', longLabel: 'Next: A S01 E04', url: 'metareel:///episode/1/1/4' });
    expect(shortcutsOf(snap({})).map((x) => x.id)).toEqual(['log', 'watchlist', 'search']);
  });
});

describe('what they were asked to do', () => {
  const said = Date.UTC(2026, 11, 10, 20);
  const action = (name: string, params: object, id = 'x') => ({ id, name, params: { owner: 'https://a#1', ...params }, createdAt: said }) as Action;
  const tick = action('markWatched', { show: '1', title: 'A', season: 1, episode: 4 });
  beforeEach(() => {
    jest.clearAllMocks();
    mockOrder.length = 0;
    mockOwner = mockAccount = 'https://a#1';
    mockQueued = [];
  });

  it('queues a tick with the time it was said', () => {
    runAction(tick);
    expect(mockEnqueue).toHaveBeenCalledWith(expect.objectContaining({ kind: 'episodes', body: expect.objectContaining({ ended_at: '2026-12-10T20:00:00.000Z' }) }));
  });
  it('queues an episode once, also when it is already waiting', () => {
    mockQueued = [{ ...(jest.requireActual<typeof import('@/offline/writes')>('@/offline/writes').episodeOp({ show: '1', title: 'A', season: 1, episode: 4, scope: 'episode', endedAt: '', tz: 'UTC' })), id: 1, status: 'pending' }];
    runAction(tick);
    expect(mockEnqueue).not.toHaveBeenCalled();
  });
  it('logs a film under a key of its own, so trying again logs it once', () => {
    runAction(action('logFilm', { id: '9', title: 'Heat' }, 'abc'));
    expect(mockEnqueue).toHaveBeenCalledWith(expect.objectContaining({ path: '/api/v1/me/watches', body: expect.objectContaining({ tmdb_id: '9', client_key: 'abc' }) }));
  });
  it('keeps to the account it was said for, also while signed out', () => {
    mockAccount = null;
    runAction(tick);
    expect(mockEnqueue).toHaveBeenCalledTimes(1);
    mockOwner = 'https://a#2';
    runAction(tick);
    expect(mockEnqueue).toHaveBeenCalledTimes(1);
  });
  it('opens a list or a search only right after it was asked', () => {
    runAction(action('openList', { id: '3' }), said + 5000);
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/list/[id]', params: { id: '3' } });
    runAction(action('search', { text: 'dune' }), said + 120_000);
    mockAccount = 'https://a#2';
    runAction(action('openList', { id: '3' }), said + 5000);
    expect(mockPush).toHaveBeenCalledTimes(1);
  });
  it('takes one off the list only once it is queued', async () => {
    mockWaiting = [tick, action('logFilm', { id: '9' }, 'y')];
    await takeActions();
    expect(mockOrder).toEqual(['queue episodes', 'remove x', 'queue watch', 'remove y']);
  });
});

describe('keeping them up to date', () => {
  const reply = (episode: number) => (path: string) =>
    Promise.resolve({ data: path.endsWith('/shows') ? { shows: [show('1', 'A', { next_episode: { season_number: 1, episode_number: episode, air_date: '2026-01-01' } })] } : path.endsWith('/watchlist') ? { titles: [] } : path.endsWith('/lists') ? { lists: [] } : { preferences: {} }, response: { ok: true, status: 200 } });
  beforeEach(() => {
    mockAccount = 'https://a#1';
    mockPublish.mockClear();
  });

  it('loads again when something changed while it was loading', async () => {
    let open!: () => void;
    const slow = new Promise<void>((r) => (open = r));
    mockGet.mockImplementation((p: string) => slow.then(() => reply(4)(p)));
    const first = refreshAssistant({ force: true });
    void refreshAssistant({ force: true });
    mockGet.mockImplementation(reply(5));
    open();
    await first;
    expect(mockPublish).toHaveBeenLastCalledWith(expect.objectContaining({ next: 'A, season 1 episode 5.' }));
  });
  it('writes nothing for someone who signed out meanwhile, and empties it on sign-out', async () => {
    mockGet.mockImplementation((p: string) => {
      mockAccount = null;
      return reply(4)(p);
    });
    await refreshAssistant({ force: true });
    expect(mockPublish).not.toHaveBeenCalled();
    mockListeners.forEach((l) => l());
    await new Promise((r) => setTimeout(r, 0));
    expect(mockPublish).toHaveBeenLastCalledWith(null);
  });
});
