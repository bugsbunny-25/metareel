import { act, render, screen, userEvent } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Alert, type AlertButton } from 'react-native';

import { ApiError } from '@/api/client';
import { queryClient } from '@/query/client';
import { WatchView } from '@/screens/WatchView';

const mockBack = jest.fn();
const mockPush = jest.fn();
const mockDelete = jest.fn();
const mockRefetch = jest.fn(() => Promise.resolve());
jest.mock('@/layout/tab-bar-space', () => ({ useTabBarSpace: () => 0 }));
jest.mock('expo-router', () => ({ useIsFocused: () => true, router: { back: () => mockBack(), push: (...a: unknown[]) => mockPush(...a) } }));
jest.mock('@/auth/session', () => ({ api: { DELETE: (...a: unknown[]) => mockDelete(...a) } }));
jest.mock('@/layout/root-header', () => ({ useDetailScroll: () => ({}) }));
const mockOffer = jest.fn();
jest.mock('@/lib/actions', () => ({ offerRelog: (...a: unknown[]) => mockOffer(...a), openEpisode: jest.fn(), openTitle: jest.fn() }));
jest.mock('@/components/FormatLogo', () => ({ FormatLogo: () => null }));
jest.mock('@/components/Poster', () => ({ Poster: () => null }));
jest.mock('@/query/client', () => {
  const { QueryClient: Client } = jest.requireActual<typeof import('@tanstack/react-query')>('@tanstack/react-query');
  return { queryClient: new Client({ defaultOptions: { queries: { retry: false } } }) };
});

type WatchQuery = { data?: object; isError: boolean; error: Error | null; fetchStatus: 'idle' | 'fetching' | 'paused'; isFetching: boolean; refetch: () => Promise<void> };
let mockWatch: WatchQuery;
jest.mock('@/data/queries', () => ({
  useWatch: () => mockWatch,
  useMyTitle: () => ({ data: undefined }),
  useSubscriptions: () => ({ data: undefined }),
}));

const watch = { id: 7, tmdb_kind: 'movie', tmdb_id: '348', title: 'Alien', subject_kind: 'movie', time_precision: 'day', watched_on: '2026-12-01' };
const loaded = (): WatchQuery => ({ data: watch, isError: false, error: null, fetchStatus: 'idle', isFetching: false, refetch: mockRefetch });

function renderView(props: Partial<React.ComponentProps<typeof WatchView>> = {}) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <WatchView id="7" {...props} />
    </QueryClientProvider>,
  );
}

/** Presses Delete, then the alert's destructive "Delete" (a native alert, so its press is called directly, in act), and lets the mutation settle. */
async function deleteWatch(user: ReturnType<typeof userEvent.setup>) {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await user.press(screen.getByRole('button', { name: 'Delete' }));
  const buttons = alert.mock.calls[0][2] as AlertButton[];
  alert.mockRestore();
  await act(async () => {
    buttons.find((b) => b.style === 'destructive')!.onPress!();
    await jest.runAllTimersAsync();
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  mockBack.mockClear();
  mockDelete.mockReset().mockResolvedValue({ data: undefined, response: { ok: true, status: 204 } }); // openapi-fetch's 204
  mockRefetch.mockClear();
});
afterEach(() => jest.useRealTimers());

describe('WatchView states', () => {
  it('spins while the watch loads', async () => {
    mockWatch = { ...loaded(), data: undefined, fetchStatus: 'fetching', isFetching: true };
    await renderView();
    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
    expect(screen.queryByText('Alien')).not.toBeOnTheScreen();
  });

  it('says a failed load failed and retries it', async () => {
    mockWatch = { ...loaded(), data: undefined, isError: true, error: new ApiError(500, 'boom') };
    const user = userEvent.setup();
    await renderView();
    expect(screen.getByText("Couldn't load this watch. It needs a connection.")).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Try again' }));
    expect(mockRefetch).toHaveBeenCalledTimes(1);
  });

  it('says so offline instead of spinning', async () => {
    mockWatch = { ...loaded(), data: undefined, fetchStatus: 'paused' };
    await renderView();
    expect(screen.getByText("Couldn't load this watch. It needs a connection.")).toBeOnTheScreen();
  });

  it('says a deleted watch is gone, with nothing to retry', async () => {
    mockWatch = { ...loaded(), data: undefined, isError: true, error: new ApiError(404, 'not found') };
    await renderView();
    expect(screen.getByText("This watch isn't in your diary any more.")).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeOnTheScreen();
  });
});

describe('WatchView delete', () => {
  it('goes back on its own screen', async () => {
    mockWatch = loaded();
    const user = userEvent.setup();
    await renderView();
    await deleteWatch(user);
    expect(mockDelete).toHaveBeenCalledWith('/api/v1/me/watches/{id}', { params: { path: { id: 7 } } });
    expect(mockBack).toHaveBeenCalledTimes(1);
    // Undo has the whole watch to log again.
    expect(mockOffer).toHaveBeenCalledWith('Watch deleted', expect.objectContaining({ id: 7 }), expect.anything(), undefined);
  });

  it('goes back before anything reloads, and never reloads the deleted watch', async () => {
    mockWatch = loaded();
    const reload = jest.spyOn(queryClient, 'invalidateQueries');
    const user = userEvent.setup();
    await renderView();
    await deleteWatch(user);
    expect(mockBack.mock.invocationCallOrder[0]).toBeLessThan(reload.mock.invocationCallOrder[0]);
    const { predicate } = reload.mock.calls[0][0]!;
    const reloads = (...queryKey: unknown[]) => predicate!({ queryKey } as never);
    expect([reloads('watch', 7), reloads('watch', 8), reloads('diary')]).toEqual([false, true, true]);
    reload.mockRestore();
  });

  it('clears the Diary selection beside the list instead of navigating away', async () => {
    mockWatch = loaded();
    const onDeleted = jest.fn();
    const user = userEvent.setup();
    await renderView({ embedded: true, onDeleted });
    await deleteWatch(user);
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('never navigates when embedded, even without a callback', async () => {
    mockWatch = loaded();
    const user = userEvent.setup();
    await renderView({ embedded: true });
    await deleteWatch(user);
    expect(mockDelete).toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('shows an edit in place: a changed line, a new one, and a cleared one leaving', async () => {
    mockWatch = { ...loaded(), data: { ...watch, seat: 'F7', edition: 'First cut' } };
    const { rerender } = await renderView();
    mockWatch = { ...loaded(), data: { ...watch, seat: 'G8', device: 'Projector' } };
    await rerender(
      <QueryClientProvider client={new QueryClient()}>
        <WatchView id="7" />
      </QueryClientProvider>,
    );
    await act(() => jest.advanceTimersByTimeAsync(1500));
    expect(screen.getByText('G8')).toBeOnTheScreen();
    expect(screen.queryByText('F7')).toBeNull();
    expect(screen.getByText('Projector')).toBeOnTheScreen();
    expect(screen.queryByText('First cut')).toBeNull();
  });

  it('is a ticket for a cinema watch, with only what was recorded', async () => {
    mockWatch = {
      ...loaded(),
      data: { ...watch, venue_kind: 'theater', venue_name_at_watch: 'Rex', venue_city_at_watch: 'Paris', rating: 8, liked: true, watch_number: 1, seat: 'H12', price_minor: 1899, currency: 'USD', notes: 'Loud.', ended_at: '2026-12-21 19:00:00', tz: 'UTC', time_precision: 'minute' },
    };
    await renderView();
    for (const t of ['Cinema', 'Alien', '★★★★', 'H12', '$18.99', 'First', 'Rex, Paris', 'Loud.']) expect(screen.getByText(t)).toBeOnTheScreen();
    expect(screen.getByText('Date')).toBeOnTheScreen();
    expect(screen.getByText('Time')).toBeOnTheScreen();
    expect(screen.queryByText('Format')).toBeNull();
    expect(screen.getByLabelText('Liked')).toBeOnTheScreen();
    expect(screen.getByText('H12').props.selectable).toBe(true);
  });

  it('leaves the time out of a watch logged to the day', async () => {
    mockWatch = loaded();
    await renderView();
    expect(screen.queryByText('Time')).toBeNull();
    expect(screen.getByText('Watched')).toBeOnTheScreen();
  });
});
