import { render, screen, userEvent } from '@testing-library/react-native';

import { ApiError } from '@/api/client';
import Charts from '@/app/(tabs)/(home,tv,movies,you,search)/charts';

jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({ cat: 'movies' }), Stack: { Screen: () => null } }));
jest.mock('@/auth/session', () => ({ api: {} }));
jest.mock('@/query/client', () => ({ queryClient: {} }));
jest.mock('@/layout/tab-bar-space', () => ({ useTabBarSpace: () => 0 }));
jest.mock('@/layout/PosterTransition', () => ({ usePosterTag: () => () => undefined }));
jest.mock('@/lib/actions', () => ({ openTitle: jest.fn() }));
jest.mock('@/lib/persisted', () => ({ usePersisted: (_: string, first: string) => [first, jest.fn()] }));
jest.mock('@/components/Poster', () => ({ Poster: () => null }));
jest.mock('@/components/ScopePicker', () => ({ ScopePicker: () => null }));
jest.mock('@/components/DateTimeField', () => ({ DateTimeField: () => null }));

const mockRefetch = jest.fn(() => Promise.resolve());
let mockChart: object;
jest.mock('@/data/queries', () => ({ usePreferences: () => ({ data: undefined }), useChartDates: () => ({ data: undefined }), useTop10: () => mockChart }));

const chart = (over: object) => ({ data: undefined, error: null, isError: false, isPending: false, isPlaceholderData: false, isFetching: false, fetchStatus: 'idle', refetch: mockRefetch, ...over });
const films = { date: '2026-12-20', items: [{ rank: 1, slug: 'a', name: 'Alien', kind: 'movie' }] };
const failed = "Couldn't load this chart. It needs a connection.";

test('offline, a chart it has never had says so and can be retried', async () => {
  mockChart = chart({ isPending: true, fetchStatus: 'paused' });
  const user = userEvent.setup();
  await render(<Charts />);
  expect(screen.getByText(failed)).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Try again' }));
  expect(mockRefetch).toHaveBeenCalledTimes(1);
});

test("offline, another day's chart is not left under the day picked", async () => {
  mockChart = chart({ data: films, isPlaceholderData: true, fetchStatus: 'paused' });
  await render(<Charts />);
  expect(screen.getByText(failed)).toBeOnTheScreen();
  expect(screen.queryByText('Alien')).toBeNull();
});

test('offline, a chart it has stays', async () => {
  mockChart = chart({ data: films, fetchStatus: 'paused' });
  await render(<Charts />);
  expect(screen.getByText('Alien')).toBeOnTheScreen();
  expect(screen.queryByText(failed)).toBeNull();
});

test('a missing chart is not a failure', async () => {
  mockChart = chart({ isError: true, error: new ApiError(404, 'not found') });
  await render(<Charts />);
  expect(screen.getByText('No chart yet')).toBeOnTheScreen();
});
