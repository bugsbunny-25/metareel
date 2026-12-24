import { act, render, screen, userEvent } from '@testing-library/react-native';

import { SearchResults } from '@/screens/SearchResults';

type Query = { data?: object; isPlaceholderData?: boolean; isFetching: boolean; isError: boolean; isSuccess: boolean; fetchStatus?: 'idle' | 'fetching' | 'paused'; refetch: () => Promise<void> };
const idle = (): Query => ({ data: undefined, isFetching: false, isError: false, isSuccess: false, refetch: jest.fn(() => Promise.resolve()) });
let mockSearch: Query;
let mockLookup: Query;

jest.mock('expo-haptics', () => ({ selectionAsync: () => Promise.resolve() }));
jest.mock('@/lib/actions', () => ({ setWatchlist: jest.fn() }));
jest.mock('@/auth/session', () => ({ api: { GET: jest.fn() } }));
jest.mock('@/screens/DiscoverRails', () => {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { DiscoverRails: () => <Text>Discover</Text> };
});
jest.mock('@/data/queries', () => ({
  useList: () => ({ data: undefined }),
  useTitleSearch: () => mockSearch,
  useShowQueue: () => ({ data: undefined }),
  useMyTitle: () => ({ data: undefined }),
}));
jest.mock('@/data/scope', () => ({ useLibrary: () => ({ data: undefined }) }));
jest.mock('@/offline', () => ({ ...jest.requireActual<typeof import('@/offline/writes')>('@/offline/writes'), useOutbox: () => [], retryWrite: jest.fn(), outbox: { discard: jest.fn() } }));
jest.mock('expo-router', () => ({ useIsFocused: () => true }));
jest.mock('@/query/client', () => ({ queryClient: { getQueriesData: () => [] } }));
jest.mock('@tanstack/react-query', () => ({ useQuery: () => mockLookup }));
jest.mock('@/data/discover-queries', () => ({ usePeopleSearch: () => ({ data: undefined }), useRefreshDiscover: () => () => undefined }));
jest.mock('@/components/TitleRow', () => {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { TitleRow: ({ title }: { title: string }) => <Text>{title}</Text> };
});

beforeEach(() => {
  jest.useFakeTimers();
  mockSearch = idle();
  mockLookup = idle();
});
afterEach(() => jest.useRealTimers());

describe('search result states', () => {
  it('shows Discover before anything is typed, and no empty message', async () => {
    await render(<SearchResults q="" discover onPick={jest.fn()} />);
    expect(screen.getByText('Discover')).toBeOnTheScreen();
    expect(screen.queryByText(/Nothing matches/)).not.toBeOnTheScreen();
  });

  it('says when a search finds nothing', async () => {
    mockSearch = { ...idle(), data: { results: [] }, isSuccess: true };
    await render(<SearchResults q=" zzqx " onPick={jest.fn()} />);
    expect(screen.getByText('Nothing matches “zzqx”.')).toBeOnTheScreen();
  });

  it('offers to clear a search that finds nothing', async () => {
    mockSearch = { ...idle(), data: { results: [] }, isSuccess: true };
    const clear = jest.fn();
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await render(<SearchResults q="zzqx" onPick={jest.fn()} onClear={clear} />);
    await user.press(screen.getByRole('button', { name: 'Clear the search' }));
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it('shows no empty message while the search runs', async () => {
    mockSearch = { ...idle(), data: { results: [] }, isSuccess: true, isFetching: true };
    await render(<SearchResults q="zzqx" onPick={jest.fn()} />);
    expect(screen.queryByText(/Nothing matches/)).not.toBeOnTheScreen();
  });

  it('keeps the rails until the first results are in, then never goes back to them', async () => {
    mockSearch = { ...idle(), isFetching: true };
    const { rerender } = await render(<SearchResults q="alien" discover onPick={jest.fn()} />);
    expect(screen.getByText('Discover')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Searching')).toBeNull();
    await act(() => jest.advanceTimersByTimeAsync(300));
    expect(screen.getByLabelText('Searching')).toBeOnTheScreen();

    mockSearch = { ...idle(), data: { results: [{ tmdb_kind: 'movie', tmdb_id: '348', title: 'Alien' }] }, isSuccess: true };
    await rerender(<SearchResults q="alien" discover onPick={jest.fn()} />);
    expect(screen.queryByText('Discover')).toBeNull();
    expect(screen.getByText('Alien')).toBeOnTheScreen();

    // The next letter: what was found stays while its results load.
    mockSearch = { ...mockSearch, isPlaceholderData: true, isFetching: true };
    await rerender(<SearchResults q="aliens" onPick={jest.fn()} />);
    expect(screen.getByText('Alien')).toBeOnTheScreen();
    expect(screen.queryByText('Discover')).toBeNull();
  });

  it('says so instead of old results when the next search fails', async () => {
    mockSearch = { ...idle(), data: { results: [{ tmdb_kind: 'movie', tmdb_id: '348', title: 'Alien' }] }, isPlaceholderData: true, fetchStatus: 'paused' };
    await render(<SearchResults q="aliens" onPick={jest.fn()} />);
    expect(screen.getByText('Search needs a connection.')).toBeOnTheScreen();
    expect(screen.queryByText('Alien')).toBeNull();
  });

  it('says a failed search failed and retries it', async () => {
    mockSearch = { ...idle(), isError: true };
    const user = userEvent.setup();
    await render(<SearchResults q="alien" discover onPick={jest.fn()} />);
    expect(screen.getByText('Search needs a connection.')).toBeOnTheScreen();
    expect(screen.queryByText(/Nothing matches/)).not.toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Try again' }));
    expect(mockSearch.refetch).toHaveBeenCalledTimes(1);
  });

  it('says a failed link lookup failed and retries the lookup', async () => {
    mockLookup = { ...idle(), isError: true };
    const user = userEvent.setup();
    await render(<SearchResults q="tt0078748" onPick={jest.fn()} />);
    expect(screen.getByText("Couldn't look up this link. It needs a connection.")).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Try again' }));
    expect(mockLookup.refetch).toHaveBeenCalledTimes(1);
    expect(mockSearch.refetch).not.toHaveBeenCalled();
  });

  it('says an offline (paused) search needs a connection instead of showing nothing', async () => {
    mockSearch = { ...idle(), fetchStatus: 'paused' };
    const user = userEvent.setup();
    await render(<SearchResults q="alien" discover onPick={jest.fn()} />);
    expect(screen.getByText('Search needs a connection.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Try again' }));
    expect(mockSearch.refetch).toHaveBeenCalledTimes(1);
  });

  it('says when a link matches no title', async () => {
    mockLookup = { ...idle(), data: { items: [] }, isSuccess: true };
    await render(<SearchResults q="tt0078748" onPick={jest.fn()} />);
    expect(screen.getByText('No title for this link')).toBeOnTheScreen();
  });
});
