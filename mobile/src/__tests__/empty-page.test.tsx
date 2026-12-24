import { QueryClient } from '@tanstack/react-query';
import { render, screen, userEvent } from '@testing-library/react-native';

import { EmptyPage } from '@/components/EmptyPage';
import { loadedPosters } from '@/data/loaded-posters';
import { arrivalStep, startArrival } from '@/lib/first-arrival';
import { queryClient } from '@/query/client';

jest.mock('expo-router', () => ({ useIsFocused: () => true }));
jest.mock('@/query/client', () => {
  const { QueryClient: Client } = jest.requireActual<typeof import('@tanstack/react-query')>('@tanstack/react-query');
  return { queryClient: new Client() };
});
jest.mock('@/components/Poster', () => ({ Poster: () => null }));

const film = (n: number) => ({ tmdb_id: String(n), title: `Film ${n}`, poster_path: `/${n}.jpg` });

describe('loadedPosters', () => {
  it('takes different posters of one kind from what is loaded', () => {
    const c = new QueryClient();
    c.setQueryData(['trending'], { items: [{ ...film(1), kind: 'tv' }, { ...film(2), kind: 'movie' }] });
    c.setQueryData(['top10', 'movies', 'US', 'netflix', ''], { items: [{ ...film(3), kind: 'movie' }, { title: 'No artwork' }] });
    c.setQueryData(['library'], { titles: [{ ...film(2), tmdb_kind: 'movie' }, { ...film(4), tmdb_kind: 'movie' }] });
    expect(loadedPosters(c, 'movie').map((p) => p.path)).toEqual(['/3.jpg', '/2.jpg', '/4.jpg']);
    expect(loadedPosters(c, 'tv').map((p) => p.path)).toEqual(['/1.jpg']);
    expect(loadedPosters(new QueryClient())).toEqual([]);
  });
});

describe('EmptyPage', () => {
  afterEach(() => queryClient.clear());

  it('has one heading, one sentence and one button, and no artwork when none is loaded', async () => {
    const press = jest.fn();
    await render(<EmptyPage heading="Nothing on the way" text="Films wait here." art="movie" action={{ title: 'Find a film', onPress: press }} />);
    expect(screen.getByRole('header', { name: 'Nothing on the way' })).toBeOnTheScreen();
    expect(screen.queryByTestId('empty-posters', { includeHiddenElements: true })).toBeNull();
    await userEvent.setup().press(screen.getByRole('button', { name: 'Find a film' }));
    expect(press).toHaveBeenCalledTimes(1);
  });

  it('fans loaded posters, hidden from the screen reader', async () => {
    queryClient.setQueryData(['trending'], { items: [1, 2, 3].map((n) => ({ ...film(n), kind: 'movie' })) });
    await render(<EmptyPage heading="Nothing" text="Yet." art="movie" />);
    expect(screen.queryByTestId('empty-posters')).toBeNull();
    expect(screen.getByTestId('empty-posters', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('the first arrival', () => {
  const at = (keys: string[], bare: boolean, focused = true, scope = 'a') => ({ scope, keys, bare, focused });
  const bare = arrivalStep(startArrival('a'), at([], true));

  it('plays the first rows of a page seen empty', () => {
    const s = arrivalStep(bare, at(['head', 'row'], true));
    expect(s.phase).toBe('ready');
    expect([...s.arrived]).toEqual(['head', 'row']);
  });
  it('waits while another screen covers the page', () => {
    expect(arrivalStep(bare, at(['row'], true, false))).toBe(bare);
  });
  it('just shows a first load, a cleared filter, another segment and an import', () => {
    const loading = arrivalStep(startArrival('a'), at([], false));
    expect(arrivalStep(loading, at(['row'], true)).phase).toBe('idle');
    const filtered = arrivalStep(bare, at([], false));
    expect(arrivalStep(filtered, at(['row'], true)).phase).toBe('idle');
    expect(arrivalStep(bare, at(['row'], true, true, 'b')).phase).toBe('idle');
    expect(arrivalStep(bare, at(['1', '2', '3', '4', '5', '6', '7'], true)).phase).toBe('idle');
  });
});
