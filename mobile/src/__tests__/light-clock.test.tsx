import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { LightClock, useClockOptions } from '@/layout/light-clock';

const Options = ({ scheme }: { scheme: 'light' | 'dark' }) => <Text testID="clock">{JSON.stringify(useClockOptions(scheme))}</Text>;
const clock = () => JSON.parse(screen.getByTestId('clock').props.children);

describe('the clock on iOS', () => {
  const page = (artworks: number, scheme: 'light' | 'dark' = 'light') => (
    <>
      <Options scheme={scheme} />
      {Array.from({ length: artworks }, (_, i) => (
        <LightClock key={i} />
      ))}
    </>
  );

  it('is white while any page has artwork behind it, and then the theme’s colour again', async () => {
    await render(page(0));
    expect(clock()).toEqual({ statusBarStyle: 'dark' });
    await screen.rerender(page(2));
    expect(clock()).toEqual({ statusBarStyle: 'light' });
    await screen.rerender(page(1));
    expect(clock()).toEqual({ statusBarStyle: 'light' });
    await screen.rerender(page(0));
    expect(clock()).toEqual({ statusBarStyle: 'dark' });
  });

  it('is white in the dark theme', async () => {
    await render(page(0, 'dark'));
    expect(clock()).toEqual({ statusBarStyle: 'light' });
  });
});
