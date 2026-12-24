import { act, render, screen, userEvent } from '@testing-library/react-native';
import { Alert } from 'react-native';

import type { DiscCopy } from '@/discs/vocab';
import { DiscView } from '@/screens/DiscView';

const mockUpdate = jest.fn();
jest.mock('@/layout/tab-bar-space', () => ({ useTabBarSpace: () => 0 }));
jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn() }, Stack: { Screen: () => null }, useIsFocused: () => true }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('@/auth/session', () => ({ currentSession: () => null, endpoint: () => '' }));
jest.mock('@/lib/actions', () => ({ openTitle: jest.fn() }));
let mockCopy: DiscCopy;
jest.mock('@/discs/data', () => ({
  useDisc: () => ({ data: mockCopy, isPending: false, error: null, refetch: () => Promise.resolve() }),
  updateDisc: (...a: unknown[]) => mockUpdate(...a),
}));

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockUpdate.mockReset();
  mockCopy = {
    id: 1,
    retailer: 'Arrow',
    price_minor: 2000,
    currency: 'GBP',
    condition: 'new',
    release: { id: 10, title: 'Alien', edition: '', media_format: 'bluray', packaging: '', parts: [], highlights: [], disc_count: 1, discs: [], special_features: [], images: [], titles: [], has_slipcover: false },
  } as unknown as DiscCopy;
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function changeRetailer(to: string) {
  const user = userEvent.setup();
  await user.press(screen.getByRole('button', { name: 'Edit' }));
  const field = screen.getByPlaceholderText('Amazon, Best Buy…');
  await user.clear(field);
  await user.type(field, to);
  await user.press(screen.getByRole('button', { name: 'Save' }));
}

describe('your copy', () => {
  it('closes the form at once and shows what you typed before the server answers', async () => {
    mockUpdate.mockReturnValue(new Promise(() => {}));
    await render(<DiscView id={1} />);
    await changeRetailer('Fopp');
    await act(() => jest.advanceTimersByTimeAsync(1000));
    expect(screen.queryByPlaceholderText('Amazon, Best Buy…')).toBeNull();
    expect(screen.getByText('Fopp · New')).toBeOnTheScreen();
    expect(screen.queryByText('Arrow · New')).toBeNull();
    expect(mockUpdate).toHaveBeenCalledWith(1, expect.objectContaining({ retailer: 'Fopp', price_minor: 2000, currency: 'GBP' }));
  });

  it('brings the form back as you left it when the server refuses', async () => {
    mockUpdate.mockRejectedValue(new Error('offline'));
    await render(<DiscView id={1} />);
    await changeRetailer('Fopp');
    await act(() => jest.advanceTimersByTimeAsync(1000));
    expect(screen.getByPlaceholderText('Amazon, Best Buy…')).toHaveDisplayValue('Fopp');
    expect(Alert.alert).toHaveBeenCalledWith('Couldn’t save', 'offline');
  });
});
