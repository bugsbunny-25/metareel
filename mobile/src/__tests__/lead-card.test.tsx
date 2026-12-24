import { act, render, screen, userEvent } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';

import { LeadCard } from '@/components/LeadCard';
import { HOLD_FILM_MS } from '@/lib/motion';

// Tonight's lead card against a real outbox: stepping on, and what a log made from it shows.

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...a: unknown[]) => mockPush(...a) }, useIsFocused: () => true }));
jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: { getItemSync: () => null, setItemSync: () => {} } }));
jest.mock('@/data/prefetch', () => ({ pressPrefetch: () => ({}), prefetchTitle: () => {} }));
const mockStop = jest.fn();
let mockNow: object | null = null;
jest.mock('@/nowshowing', () => ({ useNowShowing: () => mockNow, stopNowShowing: () => mockStop(), nowShowingProps: () => ({ venue: 'Home', startLabel: 'Started 7:30', endLabel: 'Ends 9:10' }) }));

let mockReply: (r: { status: number }) => void;
jest.mock('@/offline', () => {
  const { MemoryStore, Outbox } = jest.requireActual<typeof import('@/offline/outbox')>('@/offline/outbox');
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
  const outbox = new Outbox(new MemoryStore(), () => new Promise<{ status: number }>((r) => (mockReply = r)));
  return {
    ...jest.requireActual<object>('@/offline/writes'),
    outbox,
    retryWrite: (id: number) => outbox.retry(id),
    useOutbox: () => useSyncExternalStore(outbox.subscribe, outbox.items),
  };
});

const film = (id: string, title: string) => ({ tmdb_kind: 'movie', tmdb_id: id, title, status: 'watchlist', release_date: '2020-01-01', runtime: 100 });
let mockFilms: object[];
let mockLoading = false;
let mockRead = true;
let mockShows: object[] = [];
jest.mock('@/data/queries', () => ({
  usePreferences: () => ({ data: { country: 'US' } }),
  useShowQueue: () => ({ data: { shows: mockShows }, isFetchedAfterMount: mockRead, isLoading: mockLoading }),
  useWatchlist: () => ({ data: { titles: mockFilms }, isFetchedAfterMount: true, isLoading: false }),
  useWatchlistInsights: () => ({ data: { streaming_now: ['1', '2'].map((id) => ({ tmdb_kind: 'movie', tmdb_id: id, on_my_services: true, provider_name: 'Netflix' })) }, isFetchedAfterMount: true, isLoading: false }),
  useTitleOverview: () => ({ data: undefined, isLoading: false }),
}));

const advance = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const press = (name: string) => userEvent.setup({ advanceTimers: jest.advanceTimersByTime }).press(screen.getByRole('button', { name }));
const card = () => <LeadCard country="US" />;

let said: string[];
beforeEach(() => {
  jest.useFakeTimers();
  said = [];
  jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation((t) => void said.push(t));
  mockPush.mockClear();
  mockNow = null;
  mockLoading = false;
  mockRead = true;
  mockShows = [];
  mockFilms = [film('1', 'Heat'), film('2', 'Ran')];
  jest.requireMock<typeof import('@/offline')>('@/offline').outbox.clear();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('steps to the next pick, says it, and stops offering when there is none', async () => {
  await render(card());
  expect(screen.getByText('Heat')).toBeTruthy();
  expect(screen.getByText('1h 40m · on Netflix')).toBeTruthy();
  await press('Something else');
  await advance(1000);
  expect(screen.queryByText('Heat')).toBeNull();
  expect(screen.getByText('Ran')).toBeTruthy();
  expect(said).toEqual(['Streaming now · on your watchlist. Ran']);
  expect(screen.queryByText('Something else')).toBeNull();
});

it('shows the stars of a log while it saves, then rolls to the next pick', async () => {
  const view = await render(card());
  await press('Log Heat');
  expect(mockPush).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/log', params: expect.objectContaining({ id: '1' }) }));
  const { outbox } = jest.requireMock<typeof import('@/offline')>('@/offline');
  await act(async () => {
    outbox.enqueue({ kind: 'watch', method: 'POST', path: '/x', label: 'Heat', meta: { tmdb_kind: 'movie', tmdb_id: '1', rating: 8 } });
    void outbox.flush();
  });
  expect(screen.getByTestId('tick-saving')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Log Heat' })).toBeDisabled();
  await act(async () => mockReply({ status: 201 }));
  mockFilms = [film('2', 'Ran')];
  await view.rerender(card());
  expect(screen.getByTestId('tick-saved')).toBeTruthy();
  await advance(HOLD_FILM_MS + 1000);
  expect(screen.queryByText('Heat')).toBeNull();
  expect(screen.getByRole('button', { name: 'Log Ran' })).toBeEnabled();
});

it('puts a refused log back, with Retry', async () => {
  await render(card());
  const { outbox } = jest.requireMock<typeof import('@/offline')>('@/offline');
  await act(async () => {
    outbox.enqueue({ kind: 'watch', method: 'POST', path: '/x', label: 'Heat', meta: { tmdb_kind: 'movie', tmdb_id: '1', rating: 8 } });
    void outbox.flush();
  });
  await act(async () => mockReply({ status: 400 }));
  await advance(1000);
  expect(screen.getByText("! Didn't save.")).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Log Heat' })).toBeEnabled();
});

it('a film now showing leads, with Stop in place of Something else', async () => {
  mockNow = { kind: 'movie', id: '9', title: 'Alien', poster: '', venue: 'Home', startMs: 0, runtime: 100 };
  await render(card());
  expect(screen.getByText('Alien')).toBeTruthy();
  expect(screen.getByText('Home · Started 7:30 · Ends 9:10')).toBeTruthy();
  expect(screen.queryByText('Something else')).toBeNull();
  await press('Stop showing Alien');
  expect(mockStop).toHaveBeenCalled();
});

it('draws nothing when there is nothing to suggest, and holds its place while loading', async () => {
  mockFilms = [];
  const view = await render(card());
  expect(view.toJSON()).toBeNull();
  mockLoading = true;
  await view.rerender(card());
  expect(screen.getByLabelText('Loading')).toBeTruthy();
});

it('changes its pick for fresh data on opening, then keeps it', async () => {
  const show = (id: string) => ({ tmdb_id: id, title: `Show ${id}`, stage: 'watching', last_watched_at: `2026-01-0${id} 20:00:00`, next_episode: { season_number: 1, episode_number: 2 } });
  mockRead = false;
  const view = await render(card());
  expect(screen.getByText('Heat')).toBeTruthy();
  mockShows = [show('1')];
  mockRead = true;
  await view.rerender(card());
  await advance(1000);
  expect(screen.getByText('Show 1')).toBeTruthy();
  mockShows = [show('1'), show('2')];
  await view.rerender(card());
  await advance(1000);
  expect(screen.getByText('Show 1')).toBeTruthy();
});
