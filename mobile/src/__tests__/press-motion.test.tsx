import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, StyleSheet } from 'react-native';

import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { PillFill } from '@/components/PillFill';
import { PRESSED_SCALE } from '@/components/PressScale';
import { duration } from '@/lib/motion';

// Reanimated's Jest build keeps CSS transition props out of `style`; the style as written is here.
const inline = (el: { props: Record<string, unknown> }) => StyleSheet.flatten((el.props.jestInlineStyle ?? el.props.style) as never) as Record<string, unknown>;
const scaleOf = (el: { props: Record<string, unknown> }) =>
  ((inline(el).transform as Record<string, number>[] | undefined) ?? []).reduce((s, t) => t.scale ?? t.scaleX ?? s, undefined as number | undefined);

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

describe('press scale', () => {
  it('Button gives a little on press-in and comes back on press-out, over duration.fast', async () => {
    await render(<Button title="Save" onPress={() => {}} />);
    const button = screen.getByRole('button');
    expect(scaleOf(button)).toBe(1);
    expect(inline(button)).toMatchObject({ transitionProperty: 'transform', transitionDuration: duration.fast });
    await act(async () => fireEvent(button, 'pressIn'));
    expect(scaleOf(screen.getByRole('button'))).toBe(PRESSED_SCALE);
    await act(async () => fireEvent(screen.getByRole('button'), 'pressOut'));
    expect(scaleOf(screen.getByRole('button'))).toBe(1);
  });

  it('Chip too, and the caller still gets press-in', async () => {
    await render(<Chip label="Season 1" onPress={() => {}} />);
    await act(async () => fireEvent(screen.getByRole('button'), 'pressIn'));
    expect(scaleOf(screen.getByRole('button'))).toBe(PRESSED_SCALE);
  });

  it('does not scale a non-interactive Chip (no onPress)', async () => {
    await render(<Chip label="Static" />);
    const chip = screen.getByText('Static').parent!;
    await act(async () => fireEvent(chip, 'pressIn'));
    expect(scaleOf(chip)).toBe(1);
    expect(inline(chip).opacity).toBe(1);
  });

  it('does not scale under Reduce Motion (it still dims)', async () => {
    reduceMotion = true;
    await render(<Button title="Save" onPress={() => {}} />);
    await act(async () => fireEvent(screen.getByRole('button'), 'pressIn'));
    const button = screen.getByRole('button');
    expect(scaleOf(button)).toBeUndefined();
    expect(inline(button).transitionProperty).toBeUndefined();
    expect(inline(button).opacity).toBe(0.85);
  });
});

describe('PillFill', () => {
  it('fades and widens in, never animating its colour', async () => {
    const { rerender } = await render(<PillFill on={false} color="#222" radius={16} />);
    const fill = () => screen.getByTestId('pill-fill');
    expect(inline(fill())).toMatchObject({ opacity: 0, transitionProperty: ['opacity', 'transform'], transitionDuration: duration.base });
    expect(scaleOf(fill())).toBe(0.6);
    await rerender(<PillFill on color="#222" radius={16} />);
    expect(inline(fill())).toMatchObject({ opacity: 1, backgroundColor: '#222' });
    expect(scaleOf(fill())).toBe(1);
    expect(inline(fill()).transitionProperty).not.toContain('backgroundColor');
  });

  it('just switches under Reduce Motion', async () => {
    reduceMotion = true;
    await render(<PillFill on color="#222" radius={16} />);
    await act(async () => undefined);
    const fill = screen.getByTestId('pill-fill');
    expect(inline(fill).transitionProperty).toBeUndefined();
    expect(inline(fill).opacity).toBe(1);
  });
});
