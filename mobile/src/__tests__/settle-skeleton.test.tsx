import { act, render, screen, userEvent } from '@testing-library/react-native';
import { Text } from 'react-native';

import { MoreText } from '@/components/MoreText';
import { Settle } from '@/components/Skeleton';

const show = (loading: boolean) => (
  <Settle loading={loading} skeleton={<Text>grey</Text>}>
    <Text>real</Text>
  </Settle>
);
const hidden = { includeHiddenElements: true };

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('Settle', () => {
  it('just shows content that came before its skeleton did', async () => {
    const { rerender } = await render(show(true));
    await act(() => jest.advanceTimersByTimeAsync(100));
    await rerender(show(false));
    expect(screen.getByText('real')).toBeOnTheScreen();
    expect(screen.queryByText('grey', hidden)).toBeNull();
  });

  it('keeps a skeleton that was seen while the content fades in, out of the reading order', async () => {
    const { rerender } = await render(show(true));
    await act(() => jest.advanceTimersByTimeAsync(400));
    await rerender(show(false));
    expect(screen.getByText('real')).toBeOnTheScreen();
    expect(screen.queryByText('grey')).toBeNull();
    expect(screen.getByText('grey', hidden)).toBeOnTheScreen();
    await act(() => jest.advanceTimersByTimeAsync(300));
    expect(screen.queryByText('grey', hidden)).toBeNull();
  });
});

describe('MoreText', () => {
  it('opens to the whole text and says which way it goes', async () => {
    const user = userEvent.setup();
    await render(<MoreText text="A long life." lines={5} hint="Shows it all" />);
    expect(screen.getByText('A long life.')).toHaveProp('numberOfLines', 5);
    await user.press(screen.getByRole('button', { expanded: false }));
    expect(screen.getByText('A long life.')).not.toHaveProp('numberOfLines', 5);
    expect(screen.getByRole('button', { expanded: true })).toHaveTextContent(/Less$/);
  });
});
