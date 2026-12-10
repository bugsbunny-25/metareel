import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { StyleSheet, View as MockView } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { starAtX, Stars } from '@/components/Stars';

jest.mock('gesture-exclusion', () => ({
  GestureExclusion: (props: Record<string, unknown>) => <MockView {...props} />,
}));

const wrapper = ({ children }: { children: ReactNode }) => <GestureHandlerRootView style={{ flex: 1 }}>{children}</GestureHandlerRootView>;

describe('starAtX', () => {
  it('maps x positions monotonically across all 10 half-star steps and clears past the left edge', () => {
    const size = 36;
    const gap = 6;
    expect(starAtX(-20, size, gap)).toBeNull();
    expect(starAtX(-9.1, size, gap)).toBeNull();
    expect(starAtX(-5, size, gap)).toBe(1);
    expect(starAtX(0, size, gap)).toBe(1);
    expect(starAtX(17, size, gap)).toBe(1);
    expect(starAtX(18, size, gap)).toBe(2);
    // In the gap between star 1 and star 2: stays at 2 (never jumps backwards).
    expect(starAtX(39, size, gap)).toBe(2);
    // Star 2 starts at 42
    expect(starAtX(42, size, gap)).toBe(3);
    expect(starAtX(60, size, gap)).toBe(4);
    // Star 5 ends at 5*36 + 4*6 = 204
    expect(starAtX(180, size, gap)).toBe(9);
    expect(starAtX(190, size, gap)).toBe(10);
    expect(starAtX(300, size, gap)).toBe(10);
  });
});

describe('Stars', () => {
  it('keeps accessibility adjustable actions alongside pan scrubbing', async () => {
    const onChange = jest.fn();
    await render(<Stars value={4} onChange={onChange} />, { wrapper });
    const slider = screen.getByRole('adjustable', { name: 'Rating' });
    expect(slider).toHaveProp('accessibilityValue', { text: '2 of 5 stars' });
    await fireEvent(slider, 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    expect(onChange).toHaveBeenLastCalledWith(5);
    await fireEvent(slider, 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
    expect(onChange).toHaveBeenLastCalledWith(3);
  });

  it('renders read-only without adjustable actions or gesture exclusion when onChange is omitted', async () => {
    await render(<Stars value={7} />, { wrapper });
    const slider = screen.getByRole('adjustable', { name: 'Rating' });
    expect(slider).toHaveProp('accessibilityValue', { text: '3.5 of 5 stars' });
    expect(slider.props.accessibilityActions).toBeUndefined();
    expect(screen.queryByTestId('stars-gesture-exclusion')).toBeNull();
  });

  it('excludes Android edge-to-edge back gestures over the interactive star band', async () => {
    await render(<Stars value={5} onChange={jest.fn()} />, { wrapper });
    const exclusion = screen.getByTestId('stars-gesture-exclusion');
    expect(StyleSheet.flatten(exclusion.props.style)).toMatchObject({
      position: 'absolute',
      left: -24,
      top: -8,
      bottom: -8,
    });
  });

  it('encodes zero alpha on the unfilled half-star gradient stop for Android react-native-svg', async () => {
    await render(<Stars value={9} onChange={jest.fn()} />, { wrapper });
    type JsonNode = { type?: string; props?: Record<string, unknown>; children?: JsonNode[] };
    const collect = (node: JsonNode | JsonNode[] | null | undefined, out: JsonNode[] = []): JsonNode[] => {
      if (!node) return out;
      if (Array.isArray(node)) {
        node.forEach((n) => collect(n, out));
        return out;
      }
      if (node.type === 'RNSVGLinearGradient') out.push(node);
      if (node.children) node.children.forEach((c) => collect(c, out));
      return out;
    };
    const grads = collect(screen.toJSON() as JsonNode | JsonNode[] | null);
    expect(grads).toHaveLength(5);
    for (const g of grads) {
      // react-native-svg packs stops as [offset0, argb0, offset1, argb1]:
      // the second stop must have alpha byte 0x00 (top 8 bits of 32-bit ARGB), not 0xff black.
      const stops = g.props?.gradient as number[];
      expect(stops).toHaveLength(4);
      expect(stops[0]).toBe(0.5);
      expect(stops[2]).toBe(0.5);
      expect((stops[1] >>> 24) & 0xff).toBe(0xff);
      expect((stops[3] >>> 24) & 0xff).toBe(0x00);
    }
  });
});
