import { act, render, screen, userEvent } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import TV from '@/app/(tabs)/(tv)/tv';
import { HOLD_DONE_MS, HOLD_TICK_MS } from '@/lib/motion';
import { WAITING_AFTER_MS } from '@/offline/save-state';

// TV's To watch list against a real outbox: what one tick shows, step by step.

let mockFocused = true;
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, Link: () => null, useIsFocused: () => mockFocused }));
jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: { getItemSync: () => null, setItemSync: () => {} } }));
jest.mock('expo-haptics', () => ({ impactAsync: jest.fn(() => Promise.resolve()), ImpactFeedbackStyle: { Light: 'light' } }));
jest.mock('@/data/top10now', () => ({ useTop10Of: () => null }));
jest.mock('@/data/prefetch', () => ({ pressPrefetch: () => ({}) }));
jest.mock('@/screens/EpisodeView', () => ({ EpisodeView: () => null }));
jest.mock('@/screens/ShowView', () => ({ ShowView: () => null }));
jest.mock('@/layout/ListDetail', () => ({ ListDetail: ({ list }: { list: React.ReactNode }) => list, useTwoPane: () => false }));
jest.mock('@/layout/root-header', () => ({ nativeRootHeader: false, RootActions: () => null, RootTitle: () => null, useRootSideInsets: () => ({ left: 0, right: 0 }) }));

let mockReply: (r: { status: number }) => void;
const mockSend = jest.fn(() => new Promise<{ status: number }>((r) => (mockReply = r)));
jest.mock('@/offline', () => {
  const { MemoryStore, Outbox } = jest.requireActual<typeof import('@/offline/outbox')>('@/offline/outbox');
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
  const outbox = new Outbox(new MemoryStore(), () => mockSend());
  return {
    ...jest.requireActual<object>('@/offline/writes'),
    episodeQueued: jest.requireActual<typeof import('@/offline/settle')>('@/offline/settle').episodeQueued,
    outbox,
    enqueue: (op: Parameters<typeof outbox.enqueue>[0]) => {
      outbox.enqueue(op);
      void outbox.flush();
    },
    retryWrite: (id: number) => outbox.retry(id),
    useOutbox: () => useSyncExternalStore(outbox.subscribe, outbox.items),
  };
});

const show = (id: string, title: string, episode: number | null, watched: number, aired = 3) => ({
  tmdb_id: id,
  title,
  stage: episode ? 'watching' : 'caught_up',
  watched_episodes: watched,
  aired_episodes: aired,
  remaining_episodes: aired - watched,
  percent: (watched / aired) * 100,
  minutes_left: 0,
  next_episode: episode ? { season_number: 1, episode_number: episode, name: `Part ${episode}` } : null,
});
let mockQueue: { data: { shows: object[] }; isPending: boolean; isError: boolean; refetch: () => void };
jest.mock('@/data/queries', () => ({ useShowQueue: () => mockQueue, useUpcoming: () => ({ data: undefined, refetch: () => {} }), usePreferences: () => ({ data: { hide_episode_names: false } }) }));
const lists = (...shows: object[]) => ({ data: { shows }, isPending: false, isError: false, refetch: () => {} });

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, bottom: 34, left: 0, right: 0 } };
const page = () => (
  <SafeAreaProvider initialMetrics={metrics}>
    <TV />
  </SafeAreaProvider>
);
const advance = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const offline = () => jest.requireMock<typeof import('@/offline')>('@/offline');

let said: string[];
beforeEach(() => {
  jest.useFakeTimers();
  said = [];
  mockFocused = true;
  mockSend.mockClear();
  offline().outbox.clear();
  jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation((t) => void said.push(t));
  mockQueue = lists(show('1', 'Severance', 1, 0), show('2', 'Slow Horses', 1, 0));
});
afterEach(async () => {
  // End a send a test left open, so it doesn't hold the next one's queue.
  await act(async () => mockReply?.({ status: 201 }));
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const press = async (name: string) => {
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  await user.press(screen.getByRole('button', { name }));
};
const ticks = () => screen.getAllByRole('button', { name: 'Mark S01 E01 watched' });

it('draws the tick at once, holds it, then rolls to the next episode', async () => {
  const view = await render(page());
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  const before = Date.now();
  await user.press(ticks()[0]);
  expect(screen.getByTestId('tick-saving')).toBeOnTheScreen();
  expect(screen.getByText('Watched')).toBeOnTheScreen();
  expect(ticks()[0]).toBeBusy();
  expect(ticks()[1]).toBeEnabled();
  expect(said).toEqual(['S01 E01 marked watched. Undo is available.']);

  // A fast reply: the new list is in, the tick is still shown.
  mockQueue = lists(show('1', 'Severance', 2, 1), show('2', 'Slow Horses', 1, 0));
  await view.rerender(page());
  await act(async () => mockReply({ status: 201 }));
  if (Date.now() - before < HOLD_TICK_MS) expect(screen.getByTestId('tick-saved')).toBeOnTheScreen();
  await advance(HOLD_TICK_MS);
  expect(screen.getByText('S01 E02')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Mark S01 E02 watched' })).toBeEnabled();
  expect(said).toHaveLength(1);
});

it('says a show is caught up before its card leaves, then moves the screen reader on', async () => {
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
  mockQueue = lists(show('1', 'Severance', 3, 2), show('2', 'Slow Horses', 1, 0));
  const view = await render(page());
  await press('Mark S01 E03 watched');
  mockQueue = lists(show('1', 'Severance', null, 3), show('2', 'Slow Horses', 1, 0));
  await view.rerender(page());
  await act(async () => mockReply({ status: 201 }));
  await advance(HOLD_TICK_MS);
  expect(screen.getByText('All caught up')).toBeOnTheScreen();
  await advance(HOLD_DONE_MS);
  expect(screen.queryByText('Severance')).toBeNull();
  expect(screen.getByText('Slow Horses')).toBeOnTheScreen();
  await advance(1000);
  expect(focus).toHaveBeenCalledWith(expect.anything(), 'focus');
});

it('puts a refused tick back with Retry, and nothing else changes', async () => {
  await render(page());
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  await user.press(ticks()[0]);
  await act(async () => mockReply({ status: 404 }));
  expect(screen.getByText("! Didn't save.")).toBeOnTheScreen();
  expect(screen.queryByTestId(/^tick-/)).toBeNull();
  expect(ticks()[0]).toBeEnabled();
  await press('Retry Severance S01 E01');
  expect(mockSend).toHaveBeenCalledTimes(2);
  expect(screen.getByTestId('tick-saving')).toBeOnTheScreen();
  expect(screen.queryByText("! Didn't save.")).toBeNull();
});

it('says a slow or offline tick is waiting, in its row', async () => {
  await render(page());
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  await user.press(ticks()[0]);
  await advance(WAITING_AFTER_MS);
  expect(screen.getByText('Watched · waiting to sync')).toBeOnTheScreen();
  expect(screen.getByTestId('tick-saving')).toBeOnTheScreen();
});

it('marks once for a double tap', async () => {
  const { markEpisode } = jest.requireActual<typeof import('@/lib/actions')>('@/lib/actions');
  await render(page());
  await act(async () => {
    markEpisode('1', 'Severance', 1, 1);
    markEpisode('1', 'Severance', 1, 1);
  });
  expect(offline().outbox.items()).toHaveLength(1);
  expect(mockSend).toHaveBeenCalledTimes(1);
});

it('waits to play a change that lands while another screen covers it', async () => {
  const view = await render(page());
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  await user.press(ticks()[0]);
  mockFocused = false;
  mockQueue = lists(show('1', 'Severance', 2, 1), show('2', 'Slow Horses', 1, 0));
  await view.rerender(page());
  await act(async () => mockReply({ status: 201 }));
  await advance(5000);
  expect(screen.queryByText('S01 E02')).toBeNull();
  mockFocused = true;
  await view.rerender(page());
  await advance(HOLD_TICK_MS);
  expect(screen.getByText('S01 E02')).toBeOnTheScreen();
});
