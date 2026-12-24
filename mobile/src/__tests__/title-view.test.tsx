import type { ReactNode } from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';

import { ApiError } from '@/api/client';
import { watchedDay } from '@/data/title-state';
import { setWatchlist } from '@/lib/actions';
import { TitleView } from '@/screens/TitleView';

jest.mock('@/layout/tab-bar-space', () => ({ useTabBarSpace: () => 0 }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useIsFocused: () => true, Stack: { Screen: () => null } }));
jest.mock('@/auth/session', () => ({ api: {} }));
jest.mock('@/layout/root-header', () => ({ useDetailScroll: () => ({}), useSideInsets: () => ({}) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock('@/lib/actions', () => ({ openLog: jest.fn(), setWatchlist: jest.fn() }));
jest.mock('@/offline', () => ({ ...jest.requireActual<object>('@/offline/writes'), useOutbox: () => [] }));
jest.mock('@/components/Top10Graph', () => ({ Top10Graph: () => null }));
jest.mock('@/screens/cast-parts', () => ({ CastAndCrew: () => null }));
jest.mock('@/screens/title-parts', () => {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { About: () => null, Charting: () => null, Scores: () => null, WhereToWatch: () => null, DetailSkeleton: ({ testID }: { testID?: string }) => <View testID={testID} />, Hero: ({ title, status, children }: { title: string; status?: ReactNode; children?: ReactNode }) => (
      <>
        <Text>{title}</Text>
        {status}
        {children}
      </>
    ) };
});

type Q = { data?: object; error: unknown; isError: boolean; isLoading: boolean; isFetching: boolean; fetchStatus: 'idle' | 'fetching' | 'paused'; refetch: () => Promise<void> };
const q = (over: Partial<Q> = {}): Q => ({ error: null, isError: false, isLoading: false, isFetching: false, fetchStatus: 'idle', refetch: jest.fn(() => Promise.resolve()), ...over });
let mockOverview: Q;
let mockMine: Q;
jest.mock('@/data/queries', () => ({
  usePreferences: () => ({ data: undefined }),
  useTitleOverview: () => mockOverview,
  useMyTitle: () => mockMine,
}));

const notFound = () => q({ error: new ApiError(404, 'not found'), isError: true });
const mineData = { title: { title: 'Uncharted Film', poster_path: null }, state: null };
const connection = /need(s)? a connection/;

describe('TitleView load states', () => {
  it('shows an uncharted title (404 overview) without a connection error', async () => {
    mockOverview = notFound();
    mockMine = q({ data: mineData });
    await render(<TitleView kind="movie" id="1" />);
    expect(screen.getByText('Uncharted Film')).toBeOnTheScreen();
    expect(screen.queryByText(connection)).toBeNull();
    expect(screen.queryByText(/couldn.t be found/)).toBeNull();
  });

  it('says a title is missing when both lookups 404, with no Log or Watchlist', async () => {
    mockOverview = notFound();
    mockMine = notFound();
    await render(<TitleView kind="movie" id="1" />);
    expect(screen.getByText("This title couldn't be found.")).toBeOnTheScreen();
    expect(screen.queryByText(connection)).toBeNull();
    expect(screen.queryByText('Log')).toBeNull();
    expect(screen.queryByText('Watchlist')).toBeNull();
  });

  it('offers Log and Watchlist for a title it knows', async () => {
    mockOverview = notFound();
    mockMine = q({ data: mineData });
    await render(<TitleView kind="movie" id="1" />);
    expect(screen.getByText('Log')).toBeOnTheScreen();
    expect(screen.getByText('Watchlist')).toBeOnTheScreen();
  });

  it('keeps the loading skeleton while the overview 404s and your state is still loading', async () => {
    mockOverview = notFound();
    mockMine = q({ isLoading: true, isFetching: true, fetchStatus: 'fetching' });
    await render(<TitleView kind="movie" id="1" />);
    expect(screen.getByTestId('title-loading')).toBeOnTheScreen();
    expect(screen.queryByText(/couldn.t be found/)).toBeNull();
  });

  it('still offers a retry on a network error or offline pause', async () => {
    mockMine = q({ data: mineData });
    mockOverview = q({ error: new Error('Network request failed'), isError: true });
    const { unmount } = await render(<TitleView kind="movie" id="1" />);
    expect(screen.getByText(connection)).toBeOnTheScreen();
    await unmount();

    mockOverview = q({ fetchStatus: 'paused' });
    await render(<TitleView kind="movie" id="1" />);
    expect(screen.getByText(connection)).toBeOnTheScreen();
  });
});

describe('TitleView for a film you have watched', () => {
  const watched = (over: object = {}) => q({ data: { ...mineData, state: { status: 'completed', watch_count: 1, rating: 8, ...over } } });

  it('says so, offers Log again, and keeps the watchlist in the menu', async () => {
    const user = userEvent.setup();
    mockOverview = notFound();
    mockMine = watched();
    await render(<TitleView kind="movie" id="1" />);
    expect(screen.getByText('Watched · ★★★★')).toBeOnTheScreen();
    expect(screen.getByText('Log again')).toBeOnTheScreen();
    expect(screen.queryByText('Watchlist')).toBeNull();
    expect(screen.queryByText('Add to watchlist to see again')).toBeNull();
    const more = screen.getByRole('button', { name: 'More for Uncharted Film' });
    expect(more).toBeCollapsed();
    await user.press(more);
    await user.press(screen.getByRole('button', { name: 'Add to watchlist to see again' }));
    expect(setWatchlist).toHaveBeenLastCalledWith({ kind: 'movie', id: '1', title: 'Uncharted Film' }, true);
  });

  it('gives the day of the last watch as the line at the top does', async () => {
    const at = '2026-12-11 20:30:00';
    mockOverview = notFound();
    mockMine = watched({ last_watched_at: at });
    await render(<TitleView kind="movie" id="1" />);
    expect(screen.getByText(`Last on ${watchedDay(at)}`)).toBeOnTheScreen();
    expect(screen.getByText(`Watched · ★★★★ · ${watchedDay(at)}`)).toBeOnTheScreen();
  });

  it('says when it is on the watchlist again, and takes it off from the menu', async () => {
    const user = userEvent.setup();
    mockOverview = notFound();
    mockMine = watched({ status: 'watchlist' });
    await render(<TitleView kind="movie" id="1" />);
    expect(screen.getByText('Watched · to see again')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'More for Uncharted Film' }));
    await user.press(screen.getByRole('button', { name: 'Remove from watchlist' }));
    expect(setWatchlist).toHaveBeenLastCalledWith({ kind: 'movie', id: '1', title: 'Uncharted Film' }, false);
  });
});
