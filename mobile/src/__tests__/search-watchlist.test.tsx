import { render, screen, userEvent } from '@testing-library/react-native';

import type { OutboxItem } from '@/offline/outbox';
import { SearchResults } from '@/screens/SearchResults';

const mockSetWatchlist = jest.fn();
let mockQueued: Partial<OutboxItem>[] = [];
jest.mock('@/lib/actions', () => ({ setWatchlist: (...a: unknown[]) => mockSetWatchlist(...a) }));
jest.mock('expo-haptics', () => ({ selectionAsync: () => Promise.resolve() }));
jest.mock('@/auth/session', () => ({ api: { GET: jest.fn() }, currentSession: () => null, endpoint: () => '' }));
jest.mock('@/screens/DiscoverRails', () => ({ DiscoverRails: () => null }));
jest.mock('@/data/queries', () => ({
  useList: () => ({ data: undefined }),
  useTitleSearch: () => ({
    data: {
      results: [
        { tmdb_kind: 'movie', tmdb_id: '1', title: 'Alien', release_date: '1979-05-25' },
        { tmdb_kind: 'tv', tmdb_id: '2', title: 'Severance' },
        { tmdb_kind: 'movie', tmdb_id: '3', title: 'Heat' },
        { tmdb_kind: 'tv', tmdb_id: '4', title: 'Dexter' },
        { tmdb_kind: 'movie', tmdb_id: '5', title: 'Dune' },
        { tmdb_kind: 'movie', tmdb_id: '6', title: 'Arrival' },
      ],
    },
    isFetching: false,
    isError: false,
  }),
  useShowQueue: () => ({ data: { shows: [{ tmdb_id: '4', watched_episodes: 17, aired_episodes: 18 }] } }),
  useMyTitle: (kind: string, id: string) =>
    kind === 'movie' && id === '1518204' ? { data: { title: { title: 'Allen', poster_path: '/allen.jpg', release_date: '2026-11-13' } } } : { data: undefined },
}));
jest.mock('@/data/scope', () => ({
  useLibrary: () => ({
    data: new Map<string, object>([
      ['tv:2', { status: 'watchlist' }],
      ['tv:4', { status: 'watching', watch_count: 17, episodes_watched: 17 }],
      ['movie:5', { status: 'completed', watch_count: 1, rating: 8 }],
      ['movie:6', { status: 'watchlist', watch_count: 2 }],
    ]),
  }),
}));
jest.mock('@/offline', () => ({ ...jest.requireActual<typeof import('@/offline/writes')>('@/offline/writes'), useOutbox: () => mockQueued, retryWrite: jest.fn(), outbox: { discard: jest.fn() } }));
jest.mock('expo-router', () => ({ useIsFocused: () => true }));
jest.mock('@/query/client', () => ({ queryClient: { getQueriesData: () => [] } }));
jest.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: undefined, isFetching: false }) }));
jest.mock('@/data/discover-queries', () => ({ usePeopleSearch: () => ({ data: undefined }), useRefreshDiscover: () => () => undefined }));
jest.mock('@/components/TitleRow', () => {
  const { View, Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    TitleRow: ({ title, subtitle, right }: { title: string; subtitle?: React.ReactNode; right?: React.ReactNode }) => (
      <View>
        <Text>{title}</Text>
        {subtitle}
        {right}
      </View>
    ),
  };
});

beforeEach(() => {
  jest.useFakeTimers();
  mockSetWatchlist.mockClear();
  mockQueued = [];
});
afterEach(() => jest.useRealTimers());

describe('search results watchlist button', () => {
  it('shows which results are already on the watchlist', async () => {
    await render(<SearchResults q="a" onPick={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Add Alien to your watchlist' })).not.toBeSelected();
    expect(screen.getByRole('button', { name: 'Remove Severance from your watchlist' })).toBeSelected();
  });

  it('adds or removes a title without opening it', async () => {
    const user = userEvent.setup();
    const onPick = jest.fn();
    await render(<SearchResults q="a" onPick={onPick} />);
    await user.press(screen.getByRole('button', { name: 'Add Alien to your watchlist' }));
    expect(mockSetWatchlist).toHaveBeenLastCalledWith({ kind: 'movie', id: '1', title: 'Alien' }, true);
    await user.press(screen.getByRole('button', { name: 'Remove Severance from your watchlist' }));
    expect(mockSetWatchlist).toHaveBeenLastCalledWith({ kind: 'tv', id: '2', title: 'Severance' }, false);
    expect(onPick).not.toHaveBeenCalled();
  });

  it('shows a queued change before it reaches the server', async () => {
    mockQueued = [{ kind: 'watchlist', status: 'pending', meta: { kind: 'movie', id: '3', on: true } }];
    await render(<SearchResults q="a" onPick={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Remove Heat from your watchlist' })).toBeSelected();
  });

  it('says what you have watched, and offers the watchlist only where it belongs', async () => {
    await render(<SearchResults q="a" onPick={jest.fn()} />);
    expect(screen.getByText('Watched · ★★★★')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /Dune .*watchlist/ })).toBeNull();
    expect(screen.getByText('Watching · 17 of 18')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /Dexter .*watchlist/ })).toBeNull();
    // Watched and on the list again: both are said, and it can come off.
    expect(screen.getByText('Watched twice · to see again')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Remove Arrival from your watchlist' })).toBeSelected();
    expect(screen.getByText('On your watchlist')).toBeOnTheScreen();
  });

  it('shows a film as watched while its log waits to be sent', async () => {
    mockQueued = [{ kind: 'watch', status: 'pending', meta: { tmdb_kind: 'movie', tmdb_id: '1' } }];
    await render(<SearchResults q="a" onPick={jest.fn()} />);
    expect(screen.getByText('Watched')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /Alien .*watchlist/ })).toBeNull();
  });

  it('shows the real title for a pasted TMDB link, not the placeholder', async () => {
    const user = userEvent.setup();
    const onPick = jest.fn();
    await render(<SearchResults q="https://www.themoviedb.org/movie/1518204" onPick={onPick} />);
    expect(screen.getByText('Allen')).toBeOnTheScreen();
    expect(screen.queryByText('TMDB movie 1518204')).not.toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Add Allen to your watchlist' }));
    expect(mockSetWatchlist).toHaveBeenLastCalledWith({ kind: 'movie', id: '1518204', title: 'Allen', poster: '/allen.jpg' }, true);
  });

  it('keeps the placeholder when the linked title cannot be looked up', async () => {
    await render(<SearchResults q="https://www.themoviedb.org/movie/42" onPick={jest.fn()} />);
    expect(screen.getByText('TMDB movie 42')).toBeOnTheScreen();
  });
});
