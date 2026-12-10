import { act, render, screen } from '@testing-library/react-native';

import { BANNER_GRACE_MS, OutboxBanner } from '@/components/OutboxBanner';
import type { OutboxItem } from '@/offline';

let mockItems: OutboxItem[] = [];
jest.mock('@/offline', () => ({
  useOutbox: () => mockItems,
  flushOutbox: jest.fn(() => Promise.resolve()),
  outbox: { retry: jest.fn(), discard: jest.fn() },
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

describe('OutboxBanner grace period', () => {
  it("doesn't show a write on its first attempt until it has waited the grace period", async () => {
    mockItems = [item(1)];
    await render(<OutboxBanner />);
    expect(waiting()).toBeNull();

    await act(() => jest.advanceTimersByTime(BANNER_GRACE_MS - 1));
    expect(waiting()).toBeNull();

    await act(() => jest.advanceTimersByTime(1));
    expect(screen.getByText('1 change waiting to sync')).toBeOnTheScreen();
  });

  it('never shows a write that is sent within the grace period', async () => {
    mockItems = [item(1)];
    const view = await render(<OutboxBanner />);
    await act(() => jest.advanceTimersByTime(300));
    mockItems = [];
    await view.rerender(<OutboxBanner />);
    await act(() => jest.advanceTimersByTime(BANNER_GRACE_MS * 2));
    expect(waiting()).toBeNull();
  });

  it('shows a write at once after a failed attempt (offline, a 5xx), with or without an error text', async () => {
    mockItems = [item(1, { attempts: 1 })];
    await render(<OutboxBanner />);
    expect(screen.getByText('1 change waiting to sync')).toBeOnTheScreen();
  });

  it('shows a refused write at once', async () => {
    mockItems = [item(1, { status: 'failed', attempts: 1, lastError: 'Episode not found' })];
    await render(<OutboxBanner />);
    expect(screen.getByText(/Couldn.t sync Severance S02 E01/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeOnTheScreen();
    expect(waiting()).toBeNull();
  });

  it('shows a write queued long ago (the app was closed) at once', async () => {
    mockItems = [item(1, { createdAt: T0 - 60_000 })];
    await render(<OutboxBanner />);
    expect(screen.getByText('1 change waiting to sync')).toBeOnTheScreen();
  });

  it('stays up when an overdue write is sent and the next one is overdue too', async () => {
    mockItems = [item(1), item(2, { createdAt: T0 + 10 })];
    const view = await render(<OutboxBanner />);
    await act(() => jest.advanceTimersByTime(BANNER_GRACE_MS + 50));
    expect(screen.getByText('2 changes waiting to sync')).toBeOnTheScreen();

    // Item 1 is sent; item 2 is past its grace period already: no frame without the banner.
    mockItems = [mockItems[1]];
    await view.rerender(<OutboxBanner />);
    expect(screen.getByText('1 change waiting to sync')).toBeOnTheScreen();
  });

  it('times a new write from when it was queued, after the earlier one is sent', async () => {
    mockItems = [item(1)];
    const view = await render(<OutboxBanner />);
    await act(() => jest.advanceTimersByTime(BANNER_GRACE_MS + 10));
    expect(waiting()).toBeOnTheScreen();

    mockItems = [];
    await view.rerender(<OutboxBanner />);
    expect(waiting()).toBeNull();

    mockItems = [item(2)];
    await view.rerender(<OutboxBanner />);
    expect(waiting()).toBeNull();
    await act(() => jest.advanceTimersByTime(BANNER_GRACE_MS));
    expect(waiting()).toBeOnTheScreen();
  });

  it('only counts the kinds it was asked for', async () => {
    mockItems = [item(1, { kind: 'watch', attempts: 1 })];
    await render(<OutboxBanner kinds={['episodes']} />);
    expect(waiting()).toBeNull();
  });
});
