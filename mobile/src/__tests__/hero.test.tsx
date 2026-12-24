import { fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, StyleSheet, Text } from 'react-native';

import { Hero } from '@/screens/title-parts';

jest.mock('@/data/queries', () => ({ usePreferences: () => ({}), titleAvailabilityQuery: () => ({}) }));
jest.mock('@/data/top10now', () => ({ useTop10Of: () => null }));
jest.mock('@/data/scope', () => ({ providerName: (p: string) => p }));
jest.mock('soft-mask', () => ({ SoftMask: jest.requireActual('react-native').View }));
jest.mock('@/components/Poster', () => ({ Poster: () => null }));

const hero = (art: string | null | undefined) => (
  <Hero art={art} bleed={{ left: 16, right: 16 }} above={16} tint="#224466" title="Heat" facts="1995 · 2h 50m" lines={['Crime, Drama']} status={<Text>Watched</Text>}>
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

  it('makes a long word smaller until it fits, and with enlarged text goes further, but no smaller than at the normal size', async () => {
    const dims = jest.spyOn(jest.requireActual('react-native'), 'useWindowDimensions').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 3 });
    const broken = { nativeEvent: { lines: ['Hea', 't'].map((text) => ({ text })) } };
    await render(hero('/b.jpg'));
    const at = () => StyleSheet.flatten(screen.getByText('Heat').props.style).fontSize;
    for (let i = 0; i < 9; i++) await fireEvent(screen.getByText('Heat'), 'textLayout', broken);
    expect(at()).toBe(12);
    // It fits now, so it stays.
    await fireEvent(screen.getByText('Heat'), 'textLayout', { nativeEvent: { lines: [{ text: 'Heat' }] } });
    expect(at()).toBe(12);
    for (let i = 0; i < 9; i++) await fireEvent(screen.getByText('Heat'), 'textLayout', broken);
    expect(at()).toBe(6);
    // Back at the normal text size it starts from its full size again.
    dims.mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
    await screen.rerender(hero('/b.jpg'));
    expect(at()).toBe(30);
    dims.mockRestore();
  });

  it('fits the name again from its full size when the phone is turned', async () => {
    const layout = (width: number) => fireEvent(screen.getByText('Heat'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width, height: 36 } } });
    await render(hero('/b.jpg'));
    await layout(251);
    await fireEvent(screen.getByText('Heat'), 'textLayout', { nativeEvent: { lines: [{ text: 'Hea' }, { text: 't' }] } });
    expect(screen.getByText('Heat')).toHaveStyle({ fontSize: 28 });
    await layout(251);
    expect(screen.getByText('Heat')).toHaveStyle({ fontSize: 28 });
    await layout(560);
    expect(screen.getByText('Heat')).not.toHaveStyle({ fontSize: 28 });
  });

  it('keeps the facts on one line, and lets them wrap with enlarged text rather than cutting them', async () => {
    const dims = jest.spyOn(jest.requireActual('react-native'), 'useWindowDimensions');
    dims.mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
    const { rerender } = await render(hero('/b.jpg'));
    expect(screen.getByText('1995 · 2h 50m').props.numberOfLines).toBe(1);
    dims.mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 3 });
    await rerender(hero('/b.jpg'));
    expect(screen.getByText('1995 · 2h 50m').props.numberOfLines).toBeUndefined();
    dims.mockRestore();
  });

  it('is taller by the bar it runs behind, with the poster where it was', async () => {
    const { rerender } = await render(hero('/b.jpg'));
    const height = () => StyleSheet.flatten(screen.getByTestId('hero-art').props.style).height as number;
    const before = height();
    await rerender(
      <Hero art="/b.jpg" bleed={{ left: 16, right: 16 }} above={16 + 113} bar={113} title="Heat" facts="1995">
        <Text>Log again</Text>
      </Hero>,
    );
    expect(height()).toBe(before + 113);
    expect(screen.getByTestId('hero-art')).toHaveStyle({ top: -129, left: -16, right: -16 });
    // The shade behind the clock and Back comes with the picture.
    expect(screen.queryByTestId('hero-shade')).toBeNull();
    await fireEvent(screen.getByTestId('hero-picture'), 'load', { nativeEvent: { source: {} } });
    expect(screen.getByTestId('hero-shade')).toBeOnTheScreen();
  });

  it('goes out of focus towards the bottom once the picture is there, unless Reduce Transparency is on', async () => {
    const load = () => fireEvent(screen.getByTestId('hero-picture'), 'load', { nativeEvent: { source: {} } });
    await render(hero('/b.jpg'));
    expect(screen.queryAllByTestId('artwork-blur')).toHaveLength(0);
    await load();
    expect(screen.getAllByTestId('artwork-blur')).toHaveLength(3);
    await screen.unmount();
    const setting = jest.spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled').mockResolvedValue(true);
    await render(hero('/b.jpg'));
    await load();
    expect(screen.queryAllByTestId('artwork-blur')).toHaveLength(0);
    setting.mockRestore();
  });

  it('is the tinted card when there is no artwork', async () => {
    await render(hero(null));
    expect(screen.queryByTestId('hero-art')).toBeNull();
    expect(screen.getByTestId('hero-tint')).toBeOnTheScreen();
    for (const t of ['Heat', 'Crime, Drama', 'Watched', 'Log again']) expect(screen.getByText(t)).toBeOnTheScreen();
  });
});
