import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { starAtX, Stars } from '@/components/Stars';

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

  it('renders read-only without adjustable actions when onChange is omitted', async () => {
    await render(<Stars value={7} />, { wrapper });
    const slider = screen.getByRole('adjustable', { name: 'Rating' });
    expect(slider).toHaveProp('accessibilityValue', { text: '3.5 of 5 stars' });
    expect(slider.props.accessibilityActions).toBeUndefined();
  });
});
