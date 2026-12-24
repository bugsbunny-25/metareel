import { render, screen, userEvent } from '@testing-library/react-native';

import { SeasonMap } from '@/components/SeasonMap';
import { mapHeight, perLine, seasonSquares, SQUARE, squaresPath, type Square } from '@/data/season-map';

const ep = (n: number, air_date: string | null, watch_count = 0) => ({ season_number: 1, episode_number: n, air_date, watch_count });

it('says what each episode is: seen, next, aired or still ahead', () => {
  const episodes = [ep(1, '2026-01-01', 2), ep(2, '2026-01-02'), ep(3, '2026-01-03'), ep(4, '2026-01-04'), ep(5, '2027-01-01'), ep(6, null)];
  const squares = seasonSquares(episodes, { today: '2026-06-01', ticked: (e) => e.episode_number === 2, next: episodes[2] });
  expect(squares).toEqual(['seen', 'seen', 'next', 'aired', 'ahead', 'ahead']);
});

it('wraps a long season and grows with it', () => {
  const columns = perLine(277);
  expect(columns).toBe(15);
  expect(mapHeight(15, columns)).toBe(SQUARE);
  expect(mapHeight(16, columns)).toBeGreaterThan(SQUARE * 2);
  expect(squaresPath([0, 15], columns, 0).match(/M/g)).toHaveLength(2);
  expect(perLine(0)).toBe(1);
});

describe('SeasonMap', () => {
  const seasons = (first: Square[]) => [
    { season: 1, squares: first },
    { season: 2, squares: ['aired', 'ahead'] as Square[] },
  ];

  it('reads a season as one line and opens it', async () => {
    const pick = jest.fn();
    await render(<SeasonMap seasons={seasons(['seen', 'seen', 'next'])} current={1} onPick={pick} />);
    expect(screen.getByRole('button', { name: 'Season 1, 2 of 3 watched' })).toBeSelected();
    await userEvent.setup().press(screen.getByRole('button', { name: 'Season 2, 0 of 2 watched' }));
    expect(pick).toHaveBeenCalledWith(2);
  });

  it('fills what is newly watched together, and nothing on opening', async () => {
    const map = (s: Square[]) => <SeasonMap seasons={seasons(s)} current={1} onPick={() => {}} />;
    const view = await render(map(['seen', 'next', 'aired']));
    const { fireEvent } = jest.requireActual<typeof import('@testing-library/react-native')>('@testing-library/react-native');
    const line = screen.getByRole('button', { name: /^Season 1/ });
    await fireEvent(line.children[1] as Parameters<typeof fireEvent>[0], 'layout', { nativeEvent: { layout: { width: 277 } } });
    expect(screen.queryByTestId('squares-filling')).toBeNull();
    await view.rerender(map(['seen', 'seen', 'seen']));
    expect(screen.getByTestId('squares-filling').props.d.match(/M/g)).toHaveLength(2);
  });

  it('is left out when no season lists an episode', async () => {
    const view = await render(<SeasonMap seasons={[{ season: 1, squares: [] }]} current={1} onPick={() => {}} />);
    expect(view.toJSON()).toBeNull();
  });
});
