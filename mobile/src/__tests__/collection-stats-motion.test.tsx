import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, StyleSheet } from 'react-native';

import { PRESSED_SCALE } from '@/components/PressScale';
import { DiscSpine } from '@/discs/parts';
import type { DiscRelease } from '@/discs/vocab';
import { duration } from '@/lib/motion';
import { RatingsChart } from '@/screens/diary-parts';
import { BarChart, BarList, StatTile } from '@/screens/stats-parts';

// Reanimated's Jest build keeps CSS transition props out of `style`; the style as written is here.
const inline = (el: { props: Record<string, unknown> }) => StyleSheet.flatten((el.props.jestInlineStyle ?? el.props.style) as never) as Record<string, unknown>;
const scaleOf = (el: { props: Record<string, unknown> }) =>
  ((inline(el).transform as Record<string, number>[] | undefined) ?? []).reduce((s, t) => t.scale ?? s, undefined as number | undefined);
const translateYOf = (el: { props: Record<string, unknown> }) =>
  ((inline(el).transform as Record<string, number>[] | undefined) ?? []).reduce((y, t) => t.translateY ?? y, undefined as number | undefined);

let reduceMotion: boolean;
let listeners: ((on: boolean) => void)[];

beforeEach(() => {
  reduceMotion = false;
  listeners = [];
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockImplementation(() => Promise.resolve(reduceMotion));
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((_: string, fn: (on: boolean) => void) => {
    listeners.push(fn);
    return { remove: () => (listeners = listeners.filter((l) => l !== fn)) };
  }) as never);
});
afterEach(() => jest.restoreAllMocks());

const sampleRelease = {
  id: 42,
  title: 'Alien',
  media_format: 'bluray',
  packaging: '',
  parts: [],
  highlights: [],
  disc_count: 1,
  images: [],
  titles: [],
  has_slipcover: false,
} as unknown as DiscRelease;

describe('DiscSpine lift transition', () => {
  it('slides up on lift over duration.fast and drops the transition when Reduce Motion turns on', async () => {
    const { rerender } = await render(<DiscSpine release={sampleRelease} height={176} lifted={false} />);
    const spine = () => screen.getByTestId('disc-spine-42');
    expect(translateYOf(spine())).toBe(0);
    expect(inline(spine())).toMatchObject({ transitionProperty: 'transform', transitionDuration: duration.fast });

    await rerender(<DiscSpine release={sampleRelease} height={176} lifted />);
    expect(translateYOf(spine())).toBe(-14);

    await act(async () => listeners.forEach((fn) => fn(true)));
    expect(inline(spine()).transitionProperty).toBeUndefined();
  });
});

describe('StatTile press feedback', () => {
  it('scales on press when interactive and renders statically without onPress', async () => {
    await render(<StatTile value="12" label="Shows" onPress={() => {}} />);
    const tile = screen.getByRole('button', { name: '12 Shows' });
    expect(scaleOf(tile)).toBe(1);
    await act(async () => fireEvent(tile, 'pressIn'));
    expect(scaleOf(screen.getByRole('button', { name: '12 Shows' }))).toBe(PRESSED_SCALE);

    await render(<StatTile value="5" label="Movies" />);
    expect(screen.queryByRole('button', { name: '5 Movies' })).not.toBeOnTheScreen();
    expect(screen.getByLabelText('5 Movies')).toBeOnTheScreen();
  });
});

describe('Stats bar transitions', () => {
  it('BarList animates width over duration.slow and stops under Reduce Motion', async () => {
    await render(
      <BarList
        rows={[
          { label: 'Drama', value: 10 },
          { label: 'Sci-Fi', value: 5 },
        ]}
      />,
    );
    const bars = screen.getAllByTestId('bar-list-fill');
    expect(inline(bars[0])).toMatchObject({ width: '100%', transitionProperty: 'width', transitionDuration: duration.slow });
    expect(inline(bars[1])).toMatchObject({ width: '50%' });

    await act(async () => listeners.forEach((fn) => fn(true)));
    expect(inline(screen.getAllByTestId('bar-list-fill')[0]).transitionProperty).toBeUndefined();
  });

  it('BarChart animates height over duration.slow and clears selection on resetKey change without unmounting', async () => {
    const bars = [
      { label: 'Mon', value: 2 },
      { label: 'Tue', value: 6 },
    ];
    const { rerender } = await render(<BarChart bars={bars} format={(n) => `${n} h`} resetKey="tv-time" />);
    const fills = screen.getAllByTestId('bar-chart-fill');
    expect(inline(fills[0])).toMatchObject({ transitionProperty: 'height', transitionDuration: duration.slow });
    // Pick Mon explicitly.
    await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Mon: 2 h' })));
    expect(screen.getByText('Mon: 2 h')).toBeOnTheScreen();
    // Changing resetKey resets picked back to the last non-zero bar (Tue).
    await rerender(<BarChart bars={bars} format={(n) => `${n} ep`} resetKey="tv-count" />);
    expect(screen.getByText('Tue: 6 ep')).toBeOnTheScreen();
  });

  it('RatingsChart animates bar heights and skips transition under Reduce Motion', async () => {
    await render(<RatingsChart buckets={[{ rating: 8, watches: 4 }]} rated={4} average={8} />);
    expect(inline(screen.getAllByTestId('ratings-bar-fill')[7])).toMatchObject({
      transitionProperty: 'height',
      transitionDuration: duration.slow,
    });

    await act(async () => listeners.forEach((fn) => fn(true)));
    expect(inline(screen.getAllByTestId('ratings-bar-fill')[7]).transitionProperty).toBeUndefined();
  });
});
