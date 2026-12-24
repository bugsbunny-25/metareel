import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { OutboxNotice } from '@/components/OutboxNotice';
import { AccessibilityInfo } from 'react-native';
import { UNDO_MS } from '@/components/UndoRow';
import { undo } from '@/offline/undo';
import { claimWrite } from '@/offline/claims';
import { WAITING_AFTER_MS } from '@/offline/save-state';
import type { OutboxItem } from '@/offline';
import { SafeAreaProvider } from 'react-native-safe-area-context';

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, bottom: 34, left: 0, right: 0 } };
const wrapper = ({ children }: { children: React.ReactNode }) => <SafeAreaProvider initialMetrics={metrics}>{children}</SafeAreaProvider>;

let mockItems: OutboxItem[] = [];
jest.mock('@/offline', () => ({
  useOutbox: () => mockItems,
  flushOutbox: jest.fn(() => Promise.resolve()),
  retryWrite: jest.fn(),
  outbox: { discard: jest.fn() },
}));

const T0 = new Date(2026, 11, 10, 20, 0).getTime();

function item(id: number, patch: Partial<OutboxItem> = {}): OutboxItem {
  return {
    id,
    kind: 'episodes',
    method: 'POST',
    path: '/api/v1/me/shows/1/watched',
    label: `Severance S02 E0${id}`,
    createdAt: Date.now(),
    attempts: 0,
    nextAttemptAt: 0,
    lastError: null,
    status: 'pending',
    ...patch,
  };
}

const waiting = () => screen.queryByText(/waiting to sync/);

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(T0);
  mockItems = [];
});
afterEach(() => jest.useRealTimers());

describe('OutboxNotice grace period', () => {
  it("doesn't show a write on its first attempt until it has waited the grace period", async () => {
    mockItems = [item(1)];
    await render(<OutboxNotice />, { wrapper });
    expect(waiting()).toBeNull();

    await act(() => jest.advanceTimersByTime(WAITING_AFTER_MS - 1));
    expect(waiting()).toBeNull();

    await act(() => jest.advanceTimersByTime(1));
    expect(screen.getByText('1 change waiting to sync')).toBeOnTheScreen();
  });

  it('never shows a write that is sent within the grace period', async () => {
    mockItems = [item(1)];
    const view = await render(<OutboxNotice />, { wrapper });
    await act(() => jest.advanceTimersByTime(300));
    mockItems = [];
    await view.rerender(<OutboxNotice />);
    await act(() => jest.advanceTimersByTime(WAITING_AFTER_MS * 2));
    expect(waiting()).toBeNull();
  });

  it('shows a write at once after a failed attempt (offline, a 5xx), with or without an error text', async () => {
    mockItems = [item(1, { attempts: 1 })];
    await render(<OutboxNotice />, { wrapper });
    expect(screen.getByText('1 change waiting to sync')).toBeOnTheScreen();
  });

  it('shows a refused write at once', async () => {
    mockItems = [item(1, { status: 'failed', attempts: 1, lastError: 'Episode not found' })];
    await render(<OutboxNotice />, { wrapper });
    expect(screen.getByText(/Didn.t save Severance S02 E01/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Retry Severance S02 E01' })).toBeOnTheScreen();
    expect(waiting()).toBeNull();
  });

  it('shows a write queued long ago (the app was closed) at once', async () => {
    mockItems = [item(1, { createdAt: T0 - 60_000 })];
    await render(<OutboxNotice />, { wrapper });
    expect(screen.getByText('1 change waiting to sync')).toBeOnTheScreen();
  });

  it('stays up when an overdue write is sent and the next one is overdue too', async () => {
    mockItems = [item(1), item(2, { createdAt: T0 + 10 })];
    const view = await render(<OutboxNotice />, { wrapper });
    await act(() => jest.advanceTimersByTime(WAITING_AFTER_MS + 50));
    expect(screen.getByText('2 changes waiting to sync')).toBeOnTheScreen();

    // Item 1 is sent; item 2 is past its grace period already: no frame without the banner.
    mockItems = [mockItems[1]];
    await view.rerender(<OutboxNotice />);
    expect(screen.getByText('1 change waiting to sync')).toBeOnTheScreen();
  });

  it('times a new write from when it was queued, after the earlier one is sent', async () => {
    mockItems = [item(1)];
    const view = await render(<OutboxNotice />, { wrapper });
    await act(() => jest.advanceTimersByTime(WAITING_AFTER_MS + 10));
    expect(waiting()).toBeOnTheScreen();

    mockItems = [];
    await view.rerender(<OutboxNotice />);
    expect(waiting()).toBeNull();

    mockItems = [item(2)];
    await view.rerender(<OutboxNotice />);
    expect(waiting()).toBeNull();
    await act(() => jest.advanceTimersByTime(WAITING_AFTER_MS));
    expect(waiting()).toBeOnTheScreen();
  });

  it('leaves a refused write to its own row while that is on screen', async () => {
    mockItems = [item(1, { status: 'failed' }), item(2, { status: 'failed' })];
    const release = claimWrite(1);
    await render(<OutboxNotice />, { wrapper });
    expect(screen.getByText(/Severance S02 E02/)).toBeOnTheScreen();
    expect(screen.queryByText(/Severance S02 E01/)).toBeNull();
    await act(async () => release());
    expect(screen.getByText(/Severance S02 E01 and 1 more/)).toBeOnTheScreen();
  });
});

describe('Undo on the floating line', () => {
  const offer = () => act(() => undo.offer('Severance S02 E03 watched', null, () => []));
  const button = () => screen.queryByRole('button', { name: /^Undo/ });
  beforeEach(() => undo.clear());

  it('is offered for 6 seconds, and waits while a keyboard is on it', async () => {
    await render(<OutboxNotice />, { wrapper });
    await offer();
    expect(screen.getByText('Severance S02 E03 watched')).toBeOnTheScreen();
    await act(() => jest.advanceTimersByTime(UNDO_MS - 1000));
    await fireEvent(button()!, 'focus');
    await act(() => jest.advanceTimersByTime(UNDO_MS));
    expect(button()).toBeOnTheScreen();
    await fireEvent(button()!, 'blur');
    await act(() => jest.advanceTimersByTime(999));
    expect(button()).toBeOnTheScreen();
    await act(() => jest.advanceTimersByTime(1));
    expect(button()).toBeNull();
  });

  it('stays with a screen reader on, until Dismiss', async () => {
    jest.mocked(AccessibilityInfo.isScreenReaderEnabled).mockResolvedValueOnce(true);
    await render(<OutboxNotice />, { wrapper });
    await offer();
    await act(() => jest.advanceTimersByTime(UNDO_MS * 3));
    expect(button()).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Dismiss' }));
    expect(button()).toBeNull();
  });

  it('shows with what is still waiting to sync', async () => {
    mockItems = [item(1, { attempts: 1 })];
    await render(<OutboxNotice />, { wrapper });
    await offer();
    expect(waiting()).toBeOnTheScreen();
    expect(button()).toBeOnTheScreen();
  });
});

it('at large text the words keep the whole width and the buttons go under them', async () => {
  const size = jest.spyOn(jest.requireActual<typeof import('react-native')>('react-native'), 'useWindowDimensions');
  mockItems = [item(1, { status: 'failed' })];
  size.mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 3.1 });
  const view = await render(<OutboxNotice />, { wrapper });
  expect(screen.getByText(/Didn.t save Severance/)).toHaveStyle({ width: '100%' });
  size.mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
  await view.rerender(<OutboxNotice />);
  expect(screen.getByText(/Didn.t save Severance/)).toHaveStyle({ flex: 1 });
  size.mockRestore();
});
