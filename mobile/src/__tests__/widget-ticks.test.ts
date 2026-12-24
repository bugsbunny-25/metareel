import { api, currentSession } from '@/auth/session';
import type { UpNextProps, UpNextRow } from '@/widgets/props';
import { connectWidgetTicks, refreshWidgets, takeWidgetTicks } from '@/widgets/sync';

let mockShown: UpNextProps | null;
const mockUpdate = jest.fn((p: UpNextProps) => {
  mockShown = p;
});
let mockPress: (e: { source: string }) => void;
let mockSession: { sessionId: string; server: string } | null;
let mockSessionChanged: () => void;

jest.mock('expo-widgets', () => ({
  widgetsDirectory: null,
  addUserInteractionListener: (l: typeof mockPress) => {
    mockPress = l;
  },
}));
jest.mock('expo-file-system', () => ({}));
jest.mock('widget-props', () => ({ readWidgetProps: () => mockShown }));
jest.mock('@/widgets/UpNextWidget', () => ({
  __esModule: true,
  default: { updateSnapshot: (p: UpNextProps) => mockUpdate(p), getTimeline: async () => (mockShown ? [{ date: new Date(), props: mockShown }] : []) },
}));
jest.mock('@/widgets/BreakEvenWidget', () => ({ __esModule: true, default: { updateSnapshot: jest.fn() } }));
jest.mock('@/auth/session', () => ({
  api: { GET: jest.fn() },
  currentSession: jest.fn(() => mockSession),
  subscribeSession: (l: () => void) => {
    mockSessionChanged = l;
  },
}));

const row: UpNextRow = { title: 'Severance', line: 'S02 E03', show: '1', season: 2, episode: 3 };
const at = '2026-12-24T20:00:00.000Z';
const shown = (...items: UpNextRow[]): UpNextProps => ({ state: 'ok', items, airing: '', url: '' });
const glance = (episode: number) => ({ data: { up_next: [{ tmdb_id: '1', show_title: 'Severance', season_number: 2, episode_number: episode }] }, response: { ok: true, status: 200 } });
const settled = () => new Promise((r) => setTimeout(r, 0));

const queued: { episode: number; tickedAt: string }[] = [];
let waiting: number[] = [];
beforeEach(() => {
  mockSession = { sessionId: 's', server: 'x' };
  mockShown = shown({ ...row, tickedAt: at });
  queued.length = 0;
  waiting = [];
  jest.clearAllMocks();
  connectWidgetTicks({
    add: (t) => {
      queued.push(t);
      waiting.push(t.episode);
    },
    waiting: (r) => waiting.includes(r.episode!),
  });
});

test('a tick is queued once, with the time it was made, and keeps waiting on the widget', async () => {
  await takeWidgetTicks();
  await takeWidgetTicks();
  expect(queued).toEqual([expect.objectContaining({ show: '1', season: 2, episode: 3, tickedAt: at })]);
  expect(mockShown!.items[0]).toMatchObject({ tickedAt: at, queued: true });
});

test('nothing ticked leaves the widget alone', async () => {
  mockShown = shown(row);
  await takeWidgetTicks();
  expect(mockUpdate).not.toHaveBeenCalled();
});

test('a refresh takes ticks first, and an unsaved one still shows as waiting', async () => {
  (api.GET as jest.Mock).mockResolvedValue(glance(3));
  await refreshWidgets({ force: true });
  expect(queued).toHaveLength(1);
  expect(mockShown!.items[0]).toMatchObject({ episode: 3, queued: true });
  expect(mockShown!.items[0].tickedAt).toBeTruthy();
  // Saved: the next episode, not ticked.
  waiting = [];
  (api.GET as jest.Mock).mockResolvedValue(glance(4));
  await refreshWidgets({ force: true });
  expect(mockShown!.items[0]).toMatchObject({ episode: 4 });
  expect(mockShown!.items[0].tickedAt).toBeUndefined();
});

test('a refused tick stops waiting', async () => {
  (api.GET as jest.Mock).mockResolvedValue(glance(3));
  await takeWidgetTicks();
  waiting = [];
  await refreshWidgets({ force: true });
  expect(mockShown!.items[0].tickedAt).toBeUndefined();
});

test('a tick made while the widget refreshes is not lost', async () => {
  mockShown = shown(row);
  (api.GET as jest.Mock).mockImplementation(async () => {
    mockShown = shown({ ...row, tickedAt: at });
    return glance(3);
  });
  await refreshWidgets({ force: true });
  expect(queued).toHaveLength(1);
  expect(mockShown!.items[0].queued).toBe(true);
});

test('offline, the tick is queued and the widget keeps showing it as waiting', async () => {
  (api.GET as jest.Mock).mockRejectedValue(new Error('offline'));
  await refreshWidgets({ force: true });
  expect(queued).toHaveLength(1);
  expect(mockShown!.items[0]).toMatchObject({ tickedAt: at, queued: true });
});

test('a press while the app runs is queued at once', async () => {
  mockPress({ source: 'BreakEven' });
  await settled();
  expect(queued).toHaveLength(0);
  mockPress({ source: 'UpNext' });
  await settled();
  expect(queued).toHaveLength(1);
});

test('signing out queues the ticks, then blanks the widget', async () => {
  mockSession = null;
  expect(currentSession()).toBeNull();
  mockSessionChanged();
  await settled();
  expect(queued).toHaveLength(1);
  expect(mockShown).toMatchObject({ state: 'signedOut', items: [] });
});
