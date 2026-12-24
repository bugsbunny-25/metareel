import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { Hero } from '@/screens/title-parts';

jest.mock('@/data/queries', () => ({ usePreferences: () => ({}), titleAvailabilityQuery: () => ({}) }));
jest.mock('@/data/top10now', () => ({ useTop10Of: () => null }));
jest.mock('@/data/scope', () => ({ providerName: (p: string) => p }));
jest.mock('@/components/Poster', () => ({ Poster: () => null }));

const hero = (art: string | null | undefined) => (
  <Hero art={art} bleed={16} above={16} tint="#224466" title="Heat" facts="1995 · 2h 50m" lines={['Crime, Drama']} status={<Text>Watched</Text>}>
    <Text>Log again</Text>
  </Hero>
);

describe('Hero', () => {
  it('lays the poster over the artwork, with the state and the buttons', async () => {
    await render(hero('/b.jpg'));
    expect(screen.getByTestId('hero-art')).toBeOnTheScreen();
    expect(screen.queryByTestId('hero-tint')).toBeNull();
    for (const t of ['Heat', '1995 · 2h 50m', 'Watched', 'Log again']) expect(screen.getByText(t)).toBeOnTheScreen();
    // About lists the genres.
    expect(screen.queryByText('Crime, Drama')).toBeNull();
  });

  it('holds the artwork’s space until it is known, so nothing moves when it is', async () => {
    const { rerender } = await render(hero(undefined));
    const before = screen.getByTestId('hero-art').props.style;
    await rerender(hero('/b.jpg'));
    expect(screen.getByTestId('hero-art').props.style).toEqual(before);
  });

  it('makes a name of more than three lines smaller, so the buttons stay on the first screen', async () => {
    const lines = { nativeEvent: { lines: ['The ', 'Heat ', 'of the ', 'Night'].map((text) => ({ text })) } };
    const { rerender } = await render(hero('/b.jpg'));
    await fireEvent(screen.getByText('Heat'), 'textLayout', lines);
    expect(screen.getByText('Heat')).toHaveStyle({ fontSize: 28 });
    await rerender(hero(null));
    await fireEvent(screen.getByText('Heat'), 'textLayout', lines);
    expect(screen.getByText('Heat')).not.toHaveStyle({ fontSize: 28 });
  });

  it('is the tinted card when there is no artwork', async () => {
    await render(hero(null));
    expect(screen.queryByTestId('hero-art')).toBeNull();
    expect(screen.getByTestId('hero-tint')).toBeOnTheScreen();
    for (const t of ['Heat', 'Crime, Drama', 'Watched', 'Log again']) expect(screen.getByText(t)).toBeOnTheScreen();
  });
});
