import { act, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, StyleSheet } from 'react-native';

import { around, ScanReticle } from '@/discs/ScanReticle';

const inlineOf = (id: string) => {
  const el = screen.getByTestId(id, { includeHiddenElements: true });
  return StyleSheet.flatten(el.props.jestInlineStyle ?? el.props.style) as Record<string, unknown>;
};

let reduceMotion: boolean;
let listeners: ((on: boolean) => void)[];

beforeEach(() => {
  jest.clearAllMocks();
  reduceMotion = false;
  listeners = [];
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockImplementation(() => Promise.resolve(reduceMotion));
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((_: string, fn: (on: boolean) => void) => {
    listeners.push(fn);
    return { remove: () => (listeners = listeners.filter((l) => l !== fn)) };
  }) as never);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('ScanReticle', () => {
  it('pulses gently while scanning and pauses while looking up a barcode', async () => {
    const { rerender } = await render(<ScanReticle />);
    const active = inlineOf('scan-reticle');
    expect(active.animationName).toBeDefined();
    expect(active.animationIterationCount).toBe('infinite');
    expect(active.pointerEvents).toBe('none');

    await rerender(<ScanReticle paused />);
    const paused = inlineOf('scan-reticle');
    expect(paused.animationName).toBeUndefined();
    expect(paused.opacity).toBe(0.35);
  });

  it('stays still under Reduce Motion and follows live changes', async () => {
    reduceMotion = true;
    await render(<ScanReticle />);
    expect(inlineOf('scan-reticle').animationName).toBeUndefined();

    await act(async () => listeners.forEach((l) => l(false)));
    expect(inlineOf('scan-reticle').animationName).toBeDefined();
  });

  it('settles around the code, inside the view and never as a sliver', async () => {
    const view = { width: 360, height: 260 };
    expect(around({ x: 100, y: 100, width: 160, height: 60 }, view)).toEqual({ x: 88, y: 88, width: 184, height: 84 });
    const edge = around({ x: 340, y: 250, width: 20, height: 4 }, view);
    expect(edge.width).toBe(120);
    expect(edge.x + edge.width).toBeLessThanOrEqual(352);
    expect(edge.y + edge.height).toBeLessThanOrEqual(252);

    await render(<ScanReticle paused settled code={{ x: 100, y: 100, width: 160, height: 60 }} view={view} />);
    expect(inlineOf('scan-reticle')).toMatchObject({ left: 88, top: 88, width: 184, opacity: 1 });
    expect(inlineOf('scan-reticle').animationName).toBeUndefined();
  });
});
