import { act, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { Roll, RollCounts } from '@/components/Roll';
import { duration, ROLL_OUT_MS } from '@/lib/motion';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it('keeps the old text only while it rolls out, hidden from screen readers', async () => {
  const { rerender } = await render(<Roll text="S01 E01" />);
  await rerender(<Roll text="S01 E02" />);
  expect(screen.getByText('S01 E02')).toBeOnTheScreen();
  expect(screen.queryByText('S01 E01', { includeHiddenElements: false })).toBeNull();
  await act(async () => void jest.advanceTimersByTime(ROLL_OUT_MS + duration.slow));
  expect(screen.queryByText('S01 E01')).toBeNull();
});

it('takes the height of its text, so large text is never clipped', async () => {
  await render(<Roll text="All caught up" containerStyle={{ flex: 1 }} />);
  const box = StyleSheet.flatten(screen.toJSON() && (screen.toJSON() as unknown as { props: { style: object } }).props.style) as { height?: number; maxHeight?: number };
  expect(box.height).toBeUndefined();
  expect(box.maxHeight).toBeUndefined();
});

it('reads a line of counts as one', async () => {
  await render(<RollCounts text="5 shows · 40 episodes" />);
  expect(screen.getByLabelText('5 shows · 40 episodes')).toBeOnTheScreen();
});
