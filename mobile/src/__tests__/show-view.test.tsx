import { render, screen, userEvent } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { ShowView } from '@/screens/ShowView';

jest.mock('@/layout/tab-bar-space', () => ({ useTabBarSpace: () => 0 }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useIsFocused: () => true, Stack: { Screen: () => null } }));
jest.mock('@/auth/session', () => ({ api: { DELETE: jest.fn() } }));
jest.mock('@/layout/root-header', () => ({ useDetailScroll: () => ({}), useSideInsets: () => ({}) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock('@/lib/actions', () => ({ markEpisode: jest.fn(), openEpisode: jest.fn(), openLog: jest.fn(), setWatchlist: jest.fn() }));
let mockQueue: object[] = [];
jest.mock('@/offline', () => ({
  ...jest.requireActual<object>('@/offline/writes'),
  useOutbox: () => mockQueue,
  episodeQueued: jest.requireActual('@/offline/settle').episodeQueued,
}));
jest.mock('@/query/client', () => ({ queryClient: { invalidateQueries: jest.fn() } }));
jest.mock('@/components/Top10Graph', () => ({ Top10Graph: () => null }));
jest.mock('@/screens/cast-parts', () => ({ CastAndCrew: () => null }));
jest.mock('@/screens/title-parts', () => {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { About: () => null, Charting: () => null, Scores: () => null, WhereToWatch: () => null, Hero: ({ title, facts, status, children }: { title: string; facts?: string; status?: React.ReactNode; children?: React.ReactNode }) => (
      <>
        <Text>{title}</Text>
        <Text>{facts}</Text>
        {status}
        {children}
      </>
    ) };
});

type ShowQuery = { data?: object; isError: boolean; fetchStatus: 'idle' | 'fetching' | 'paused'; isFetching: boolean; refetch: () => Promise<void> };
let mockShow: ShowQuery;
let mockOverview: { data?: object } = {};
const mockRefetch = jest.fn(() => Promise.resolve());
jest.mock('@/data/queries', () => ({
  useShow: () => mockShow,
  usePreferences: () => ({ data: undefined }),
  useTitleOverview: () => mockOverview,
  useMyTitle: () => ({ data: undefined }),
}));

const episode = (n: number, air_date: string) => ({ season_number: 1, episode_number: n, name: `Episode ${n}`, air_date, watch_count: 0 });
const show = (episodes: object[]): ShowQuery => ({
  data: {
    title: { title: 'Severance' },
    progress: { watched_episodes: 0, aired_episodes: 1, percent: 0 },
    seasons: episodes.length ? [{ season_number: 1, watched_episodes: 0, total_episodes: episodes.length, episodes }] : [],
  },
  isError: false,
  fetchStatus: 'idle',
  isFetching: false,
  refetch: mockRefetch,
});

function renderShow() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ShowView id="95396" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  jest.useFakeTimers();
  mockRefetch.mockClear();
  mockQueue = [];
  mockOverview = {};
});
afterEach(() => jest.useRealTimers());

describe('ShowView years', () => {
  it.each([
    ['2024-01-05', '2024-12-01', 'Ended', '2024'],
    ['2019-01-05', '2024-12-01', 'Canceled', '2019–2024'],
    ['2019-01-05', '2026-12-01', 'Returning Series', '2019–'],
  ])('from %s to %s, %s: %s', async (release_date, last_air_date, status, years) => {
    mockShow = show([]);
    mockOverview = { data: { metadata: { release_date, last_air_date, status } } };
    await renderShow();
    expect(screen.getByText(years)).toBeOnTheScreen();
  });
});

describe('ShowView states', () => {
  it('says a failed load failed and retries it', async () => {
    mockShow = { ...show([]), data: undefined, isError: true };
    const user = userEvent.setup();
    await renderShow();
    expect(screen.getByText("Couldn't load this show. It needs a connection.")).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Try again' }));
    expect(mockRefetch).toHaveBeenCalledTimes(1);
  });

  it('says so offline instead of spinning', async () => {
    mockShow = { ...show([]), data: undefined, fetchStatus: 'paused' };
    await renderShow();
    expect(screen.getByText("Couldn't load this show. It needs a connection.")).toBeOnTheScreen();
  });

  it('says when a show has no episodes listed', async () => {
    mockShow = show([]);
    await renderShow();
    expect(screen.getByText('No episodes listed yet.')).toBeOnTheScreen();
  });

  it('says so for a season that lists no episodes, not an empty panel', async () => {
    const s = show([]);
    mockShow = { ...s, data: { ...s.data, seasons: [{ season_number: 1, watched_episodes: 0, total_episodes: 0, episodes: [] }] } };
    await renderShow();
    expect(screen.getByText('No episodes listed yet.')).toBeOnTheScreen();
  });
});

// The tick is enabled once an episode has aired on the device's day. Late on
// 9 December and just after midnight on the 10th, local time: in any zone but
// UTC one of these is on a different UTC day, which the old UTC date got wrong.
describe('ShowView aired episodes follow the local day', () => {
  it("doesn't let you tick tomorrow's episode late in the evening", async () => {
    jest.setSystemTime(new Date(2026, 11, 9, 23, 30));
    mockShow = show([episode(1, '2026-12-09'), episode(2, '2026-12-10')]);
    await renderShow();
    expect(screen.getByRole('checkbox', { name: 'S01 E01 watched' })).toBeEnabled();
    expect(screen.getByRole('checkbox', { name: 'S01 E02 watched' })).toBeDisabled();
    expect(screen.getByText('Airs 2026-12-10')).toBeOnTheScreen();
  });

  it("lets you tick today's episode just after midnight", async () => {
    jest.setSystemTime(new Date(2026, 11, 10, 0, 30));
    mockShow = show([episode(1, '2026-12-10'), episode(2, '2026-12-11')]);
    await renderShow();
    expect(screen.getByRole('checkbox', { name: 'S01 E01 watched' })).toBeEnabled();
    expect(screen.getByRole('checkbox', { name: 'S01 E02 watched' })).toBeDisabled();
  });
});

describe('ShowView pending ticks', () => {
  const queued = (meta: object) => ({ id: 1, kind: 'episodes', status: 'pending', attempts: 0, createdAt: 0, nextAttemptAt: 0, lastError: null, meta: { show: '95396', ...meta } });

  it('marks a queued tick busy and disabled, not by colour alone', async () => {
    jest.setSystemTime(new Date(2026, 11, 10, 12));
    mockShow = show([episode(1, '2026-12-01'), episode(2, '2026-12-02')]);
    mockQueue = [queued({ season: 1, episode: 1, scope: 'episode' })];
    await renderShow();
    const tick = screen.getByRole('checkbox', { name: 'S01 E01 watched' });
    expect(tick).toBeBusy();
    expect(tick).toBeChecked();
    expect(tick).toBeDisabled();
    const next = screen.getByRole('checkbox', { name: 'S01 E02 watched' });
    expect(next).not.toBeBusy();
    expect(next).not.toBeChecked();
    expect(next).toBeEnabled();
  });

  it('counts an "up to" mark as pending for the episodes it covers', async () => {
    jest.setSystemTime(new Date(2026, 11, 10, 12));
    mockShow = show([episode(1, '2026-12-01'), episode(2, '2026-12-02'), episode(3, '2026-12-03')]);
    mockQueue = [queued({ season: 1, episode: 2, scope: 'up_to' })];
    await renderShow();
    expect(screen.getByRole('checkbox', { name: 'S01 E01 watched' })).toBeBusy();
    expect(screen.getByRole('checkbox', { name: 'S01 E02 watched' })).toBeBusy();
    // Its ticks wait for the reply and then draw together.
    expect(screen.queryByTestId('tick-saving')).toBeNull();
    expect(screen.queryByText('Watched just now')).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'S01 E03 watched' })).not.toBeBusy();
  });
});

describe('ShowView follow-through', () => {
  const write = (patch: object) => ({ id: 1, kind: 'episodes', status: 'pending', attempts: 0, createdAt: Date.now(), nextAttemptAt: 0, lastError: null, label: 'Severance S01 E01', meta: { show: '95396', season: 1, episode: 1, scope: 'episode' }, ...patch });
  const page = () => (
    <QueryClientProvider client={new QueryClient()}>
      <ShowView id="95396" />
    </QueryClientProvider>
  );
  beforeEach(() => jest.setSystemTime(new Date(2026, 11, 10, 12)));

  it('says so in the row while saving and after, and moves the Log button on', async () => {
    mockShow = show([episode(1, '2026-12-01'), episode(2, '2026-12-02')]);
    mockQueue = [write({})];
    const { rerender } = await render(page());
    expect(screen.getByText('Watched just now')).toBeOnTheScreen();
    expect(screen.getByText('Log S01 E02')).toBeOnTheScreen();
    mockQueue = [];
    mockShow = show([{ ...episode(1, '2026-12-01'), watch_count: 1 }, episode(2, '2026-12-02')]);
    await rerender(page());
    expect(screen.getByTestId('tick-saved')).toBeOnTheScreen();
    expect(screen.getByText('Watched just now')).toBeOnTheScreen();
  });

  it('leaves an episode watched before as it is when "up to here" covers it', async () => {
    mockShow = show([{ ...episode(1, '2026-12-01'), watch_count: 1 }, episode(2, '2026-12-02')]);
    mockQueue = [write({ meta: { show: '95396', season: 1, episode: 2, scope: 'up_to' } })];
    const { rerender } = await render(page());
    expect(screen.queryByText('Watched just now')).toBeNull();
    // The page can have the new marks just before the write leaves the queue.
    mockQueue = [write({ attempts: 1, meta: { show: '95396', season: 1, episode: 2, scope: 'up_to' } })];
    mockShow = show([1, 2].map((n) => ({ ...episode(n, `2026-12-0${n}`), watch_count: 1 })));
    await rerender(page());
    expect(screen.getByText('2026-12-01')).toBeOnTheScreen();
    expect(screen.getAllByText('Watched just now')).toHaveLength(1);
    expect(screen.queryByText('Watched · waiting to sync')).toBeNull();
  });

  it('puts a refused tick back, with Retry in the row', async () => {
    mockShow = show([episode(1, '2026-12-01')]);
    mockQueue = [write({ status: 'failed', attempts: 1 })];
    await render(page());
    const tick = screen.getByRole('checkbox', { name: 'S01 E01 watched' });
    expect(tick).not.toBeChecked();
    expect(tick).toBeEnabled();
    expect(screen.getByText("! Didn't save.")).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Retry Severance S01 E01' })).toBeOnTheScreen();
  });

  it('says a slow tick is waiting', async () => {
    mockShow = show([episode(1, '2026-12-01')]);
    mockQueue = [write({ attempts: 1 })];
    await render(page());
    expect(screen.getByText('Watched · waiting to sync')).toBeOnTheScreen();
  });
});

describe('ShowView says where you are with it', () => {
  const withState = (state: object | null, watched: number, episodes: object[]) => {
    const s = show(episodes);
    return { ...s, data: { ...s.data, state, progress: { watched_episodes: watched, aired_episodes: 2, percent: watched * 50 } } };
  };
  const seen = (n: number) => ({ ...episode(n, '2026-12-01'), watch_count: 1 });

  beforeEach(() => jest.setSystemTime(new Date(2026, 11, 10, 12)));

  it('part-way: how far, the next episode, and no watchlist', async () => {
    mockShow = withState({ status: 'watching', watch_count: 1 }, 1, [seen(1), episode(2, '2026-12-02')]);
    await renderShow();
    expect(screen.getByText('Watching · 1 of 2')).toBeOnTheScreen();
    expect(screen.getByText('Log S01 E02')).toBeOnTheScreen();
    expect(screen.queryByText('Watchlist')).toBeNull();
  });

  it('finished: watched, with the watchlist in the menu', async () => {
    mockShow = withState({ status: 'completed', watch_count: 2 }, 2, [seen(1), seen(2)]);
    await renderShow();
    expect(screen.getByText('Watched · all 2')).toBeOnTheScreen();
    expect(screen.queryByText('Watchlist')).toBeNull();
    expect(screen.getByRole('button', { name: 'More for Severance' })).toBeOnTheScreen();
  });

  it('not started: the watchlist is offered', async () => {
    mockShow = withState(null, 0, [episode(1, '2026-12-01'), episode(2, '2026-12-02')]);
    await renderShow();
    expect(screen.getByLabelText('0 of 2 aired episodes')).toBeOnTheScreen();
    expect(screen.getByText('Watchlist')).toBeOnTheScreen();
  });
});
