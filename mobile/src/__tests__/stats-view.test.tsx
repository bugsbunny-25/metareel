import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { duration } from '@/lib/motion';
import { plainTime, StatsView } from '@/screens/StatsView';

let mockQuery: Record<string, unknown>;
jest.mock('@/data/queries', () => ({ useDetailedStats: () => mockQuery }));
jest.mock('@/query/client', () => ({ queryClient: { getQueriesData: () => [], getQueryCache: () => ({ getAll: () => [] }) } }));
jest.mock('@/data/loaded-posters', () => ({ loadedPosters: () => [] }));
jest.mock('@/lib/actions', () => ({ findTitle: jest.fn(), openTitle: jest.fn() }));
jest.mock('@/lib/persisted', () => ({ usePersisted: () => ['tv', () => {}] }));
jest.mock('@/layout/tab-bar-space', () => ({ useTabBarSpace: () => 0 }));

const stats = {
  watches: 9,
  minutes: 900,
  episodes: 9,
  trend: {
    weeks: [
      { label: '2026-12-07', watches: 2, minutes: 45 },
      { label: '2026-12-14', watches: 1, minutes: 60 },
      { label: '2026-12-21', watches: 6, minutes: 1200 },
    ],
    months: [{ label: '2026-12', watches: 9, minutes: 900 }],
    years: [{ label: '2026', watches: 9, minutes: 900 }],
  },
  genres: [{ label: 'Drama', count: 3 }],
  directors: [],
  actors: [{ person_id: 1, name: 'Someone', watches: 3 }],
};
const loaded = (data: unknown, more = {}) => ({ data, isError: false, isPlaceholderData: false, fetchStatus: 'idle', isFetching: false, refetch: jest.fn(), ...more });

beforeEach(() => {
  mockQuery = loaded(stats);
});

test('a time in words', () => {
  expect([0, 1, 45, 60, 1200].map(plainTime)).toEqual(['0 hours', '1 minute', '45 minutes', '1 hour', '20 hours']);
});

test('opens on this week, and a tapped bar reads its week', async () => {
  await render(<StatsView />);
  expect(screen.getByLabelText('This week: 20 hours, 6 episodes')).toBeOnTheScreen();
  const bar = screen.getByRole('button', { name: /^Week of .*: 45 minutes$/ });
  expect(bar).not.toBeSelected();
  await act(async () => fireEvent.press(bar));
  expect(screen.getByLabelText(/^Week of .*: 45 minutes, 2 episodes$/)).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: /^Week of .*: 45 minutes$/ })).toBeSelected();
  expect(StyleSheet.flatten(screen.getAllByTestId('bar-chart-fill')[0].props.jestInlineStyle as never)).toMatchObject({ transitionDuration: duration.slow });
});

test('each line opens its panel in place, and closes it again', async () => {
  jest.useFakeTimers();
  await render(<StatsView />);
  const line = () => screen.getByRole('button', { name: 'Genres' });
  expect(line()).toBeCollapsed();
  expect(screen.queryByText('Drama')).toBeNull();
  await act(async () => fireEvent.press(line()));
  expect(line()).toBeExpanded();
  expect(screen.getByText('Drama')).toBeOnTheScreen();
  // Another line leaves this one open.
  await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Actors' })));
  expect(screen.getByText('Drama')).toBeOnTheScreen();
  await act(async () => fireEvent.press(line()));
  await act(async () => jest.advanceTimersByTime(duration.base + 50));
  expect(screen.queryByText('Drama', { includeHiddenElements: true })).toBeNull();
  jest.useRealTimers();
});

test('while the other kind loads, the words follow the numbers on screen', async () => {
  mockQuery = loaded(stats, { isPlaceholderData: true, fetchStatus: 'fetching' });
  await render(<StatsView initial="movie" />);
  expect(screen.getByLabelText('This week: 20 hours, 6 episodes')).toBeOnTheScreen();
});

test('offline it says so, instead of showing the other kind for ever', async () => {
  mockQuery = loaded(stats, { isPlaceholderData: true, fetchStatus: 'paused' });
  await render(<StatsView initial="movie" />);
  expect(screen.getByText(/Couldn't load your statistics/)).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: /Try again/ })).toBeOnTheScreen();
});

test('nothing logged gets the next step', async () => {
  mockQuery = loaded({ ...stats, watches: 0 });
  await render(<StatsView initial="movie" />);
  expect(screen.getByText('No movies logged yet')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Find a movie' })).toBeOnTheScreen();
});
