import { act, render, screen, userEvent } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';

import { SessionList } from '@/components/SessionList';
import { agentLabel, deviceLabel } from '@/lib/device-label';

const mockDelete = jest.fn();
const mockInvalidate = jest.fn(() => Promise.resolve());
jest.mock('@/auth/session', () => ({ api: { DELETE: (...a: unknown[]) => mockDelete(...a) } }));
const mockAnnounce = jest.fn();
jest.mock('@/lib/announce', () => ({ announce: (t: string) => mockAnnounce(t) }));
jest.mock('@/query/client', () => ({ queryClient: { invalidateQueries: (...a: unknown[]) => mockInvalidate(...(a as [])) } }));

type Session = { id: number; current?: boolean; device_name?: string; user_agent?: string; last_seen_at?: string; created_at?: string };
let mockAccount: { data?: { sessions: Session[] }; isError: boolean; isFetching: boolean; refetch: jest.Mock };
jest.mock('@/data/queries', () => ({ useAccount: () => mockAccount }));

const ok = (data?: object) => Promise.resolve({ data, response: { ok: true, status: data ? 200 : 204 } });
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';

function loaded(sessions: Session[]) {
  mockAccount = { data: { sessions }, isError: false, isFetching: false, refetch: jest.fn() };
}

/** Presses the alert's button with this text (the confirmation) and lets the request settle. */
async function confirm(text: string) {
  const buttons = (jest.mocked(Alert.alert).mock.calls.at(-1)?.[2] ?? []) as AlertButton[];
  await act(async () => {
    buttons.find((b) => b.text === text)?.onPress?.();
    await jest.runAllTimersAsync();
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockDelete.mockReset();
  mockInvalidate.mockClear();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('deviceLabel', () => {
  it('prefers the name the device gave at sign-in', () => {
    expect(deviceLabel({ device_name: ' Kitchen iPad ', user_agent: SAFARI })).toBe('Kitchen iPad');
  });
  it('falls back to the browser and system from the user agent', () => {
    expect(deviceLabel({ device_name: '', user_agent: SAFARI })).toBe('Safari on macOS');
    expect(agentLabel('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36')).toBe('Chrome on Android');
  });
  it("shows an app's own name, and Unknown device with no agent", () => {
    expect(agentLabel('tides/2.3 (darwin)')).toBe('tides');
    expect(deviceLabel({})).toBe('Unknown device');
  });
});

describe('SessionList', () => {
  const sessions: Session[] = [
    { id: 1, current: true, device_name: 'Pixel 9', created_at: '2026-11-01T10:00:00Z' },
    { id: 2, device_name: '', user_agent: SAFARI, last_seen_at: '2026-12-01T10:00:00Z', created_at: '2026-10-01T10:00:00Z' },
    { id: 3, device_name: 'iPhone 17', last_seen_at: '2026-12-02T10:00:00Z', created_at: '2026-10-02T10:00:00Z' },
  ];

  it('labels each session by its device and marks this one', async () => {
    loaded(sessions);
    await render(<SessionList />);
    expect(screen.getByLabelText('3 sessions active')).toBeOnTheScreen();
    expect(screen.getByText('This device', { exact: false })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Sign out Safari on macOS' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Sign out iPhone 17' })).toBeOnTheScreen();
    // This phone signs out from the foot of Settings, not from its row.
    expect(screen.queryByRole('button', { name: 'Sign out Pixel 9' })).not.toBeOnTheScreen();
  });

  it('signs one session out after confirming, then reloads the list', async () => {
    loaded(sessions);
    mockDelete.mockReturnValue(ok());
    const user = userEvent.setup();
    await render(<SessionList />);
    await user.press(screen.getByRole('button', { name: 'Sign out iPhone 17' }));
    expect(mockDelete).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenLastCalledWith('Sign out iPhone 17?', expect.any(String), expect.any(Array));
    await confirm('Sign out');
    expect(mockDelete).toHaveBeenCalledWith('/api/v1/me/sessions/{id}', { params: { path: { id: 3 } } });
    expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ['account'] });
    expect(mockAnnounce).toHaveBeenCalledWith('Signed out iPhone 17.');
    expect(Alert.alert).toHaveBeenCalledTimes(1); // only the question
  });

  it('keeps a signed-out row until its space has closed, unreadable meanwhile', async () => {
    loaded(sessions);
    const { rerender } = await render(<SessionList />);
    loaded(sessions.slice(0, 2));
    await rerender(<SessionList />);
    expect(screen.queryByText('iPhone 17')).toBeNull(); // hidden from the reading order at once
    expect(screen.getByText('iPhone 17', { includeHiddenElements: true })).toBeOnTheScreen();
    await act(() => jest.advanceTimersByTimeAsync(600));
    expect(screen.queryByText('iPhone 17', { includeHiddenElements: true })).toBeNull();
  });

  it('signs out everywhere else', async () => {
    loaded(sessions);
    mockDelete.mockReturnValue(ok({ ended: 2 }));
    const user = userEvent.setup();
    await render(<SessionList />);
    await user.press(screen.getByRole('button', { name: 'Sign out everywhere else' }));
    await confirm('Sign out others');
    expect(mockDelete).toHaveBeenCalledWith('/api/v1/me/sessions');
    expect(mockAnnounce).toHaveBeenCalledWith('Signed out 2 sessions.');
  });

  it('says so when the server refuses', async () => {
    loaded(sessions);
    mockDelete.mockReturnValue(Promise.resolve({ error: { error: 'session not found' }, response: { ok: false, status: 404 } }));
    const user = userEvent.setup();
    await render(<SessionList />);
    await user.press(screen.getByRole('button', { name: 'Sign out iPhone 17' }));
    await confirm('Sign out');
    expect(Alert.alert).toHaveBeenLastCalledWith("Couldn't sign it out", 'session not found');
    expect(mockInvalidate).not.toHaveBeenCalled();
  });

  it('has no sign-out-all with only this session', async () => {
    loaded([sessions[0]]);
    await render(<SessionList />);
    expect(screen.getByLabelText('1 session active')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Sign out everywhere else' })).not.toBeOnTheScreen();
  });

  it('offers a retry when the account fails to load', async () => {
    mockAccount = { data: undefined, isError: true, isFetching: false, refetch: jest.fn() };
    await render(<SessionList />);
    expect(screen.getByText("Couldn't load your sessions.")).toBeOnTheScreen();
  });
});
