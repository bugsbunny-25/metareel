import { act, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, StyleSheet } from 'react-native';

import { Button } from '@/components/Button';
import { Skeleton, SkeletonGroup } from '@/components/Skeleton';
import { BUSY_DELAY, duration, easeOut, SKELETON_DELAY } from '@/lib/motion';
import { tokens } from '@/theme/tokens';

const advance = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
const styleOf = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style) as Record<string, unknown>;
// Reanimated's Jest build keeps CSS animation props out of `style`; the style as written is here.
const inlineOf = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.jestInlineStyle ?? screen.getByTestId(id).props.style) as Record<string, unknown>;

let reduceMotion: boolean;
let listeners: ((on: boolean) => void)[];

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  reduceMotion = false;
  listeners = [];
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockImplementation(() => Promise.resolve(reduceMotion));
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((_: string, fn: (on: boolean) => void) => {
    listeners.push(fn);
    return { remove: () => (listeners = listeners.filter((l) => l !== fn)) };
  }) as never);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('motion tokens', () => {
  it('come from the web tokens', () => {
    expect(duration).toEqual({ fast: 120, base: 200, slow: 320 });
    expect(tokens.easing.out).toEqual([0.22, 1, 0.36, 1]);
    expect(easeOut).toBeDefined();
  });
});

describe('Button busy', () => {
  it('is disabled at once but keeps its label until the work is slow', async () => {
    await render(<Button title="Save" busy />);
    const button = screen.getByRole('button');
    expect(button).toBeDisabled();
    expect(button).toBeBusy();
    expect(screen.getByText('Save')).toBeOnTheScreen();
    await advance(BUSY_DELAY - 1);
    expect(screen.queryByTestId('button-spinner')).toBeNull();
    await advance(1);
    expect(screen.getByTestId('button-spinner')).toBeOnTheScreen();
    expect(screen.queryByText('Save')).toBeNull();
  });

  it('a quick write never shows the spinner, and the next slow one waits again', async () => {
    const { rerender } = await render(<Button title="Save" busy />);
    await advance(BUSY_DELAY - 50);
    await rerender(<Button title="Save" />);
    await advance(1000);
    expect(screen.queryByTestId('button-spinner')).toBeNull();
    await rerender(<Button title="Save" busy />);
    await advance(BUSY_DELAY - 1);
    expect(screen.queryByTestId('button-spinner')).toBeNull();
    await advance(1);
    expect(screen.getByTestId('button-spinner')).toBeOnTheScreen();
  });
});

describe('Skeleton', () => {
  it('holds its size from the first frame and appears only after the threshold', async () => {
    await render(<Skeleton width={92} height={138} />);
    expect(styleOf('skeleton-pending')).toMatchObject({ width: 92, height: 138 });
    expect(styleOf('skeleton-pending').backgroundColor).toBeUndefined();
    await advance(SKELETON_DELAY - 1);
    expect(screen.queryByTestId('skeleton')).toBeNull();
    await advance(1);
    expect(styleOf('skeleton')).toMatchObject({ width: 92, height: 138 });
    expect([tokens.dark.bgElevated, tokens.light.bgElevated]).toContain(styleOf('skeleton').backgroundColor);
  });

  it('pulses normally', async () => {
    await render(<Skeleton width={92} height={138} />);
    await advance(SKELETON_DELAY);
    expect(inlineOf('skeleton').animationName).toBeDefined();
  });

  it('is still under Reduce Motion, and follows the setting when it changes', async () => {
    reduceMotion = true;
    await render(<Skeleton width={92} height={138} />);
    await advance(SKELETON_DELAY);
    expect(inlineOf('skeleton').animationName).toBeUndefined();
    await act(async () => listeners.forEach((l) => l(false)));
    expect(inlineOf('skeleton').animationName).toBeDefined();
  });

  it('a group is one busy "Loading" element for screen readers', async () => {
    await render(
      <SkeletonGroup testID="group">
        <Skeleton width={10} height={10} />
      </SkeletonGroup>,
    );
    const group = screen.getByTestId('group');
    expect(group).toBeBusy();
    expect(group).toHaveAccessibleName('Loading');
  });

  it('shares a single AccessibilityInfo subscription across mounted skeletons', async () => {
    await render(
      <>
        <Skeleton width={40} height={40} />
        <Skeleton width={40} height={40} />
        <Skeleton width={40} height={40} />
      </>,
    );
    const reduceCalls = (AccessibilityInfo.addEventListener as jest.Mock).mock.calls.filter(([ev]) => ev === 'reduceMotionChanged');
    expect(reduceCalls).toHaveLength(1);
    expect(AccessibilityInfo.isReduceMotionEnabled).toHaveBeenCalledTimes(1);
  });
});
