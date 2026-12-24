import { render, screen } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

import { TickButton } from '@/components/Media';
import { errorHaptic, selectionHaptic, successHaptic, tickHaptic } from '@/lib/haptics';

jest.mock('expo-router', () => ({ Link: () => null, useIsFocused: () => true }));
jest.mock('@/offline', () => ({}));
jest.mock('@/data/top10now', () => ({ useTop10Of: () => null }));
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(() => Promise.resolve()),
  selectionAsync: jest.fn(() => Promise.resolve()),
  notificationAsync: jest.fn(() => Promise.resolve()),
  performAndroidHapticsAsync: jest.fn(() => Promise.reject(new Error('HapticTypeNotSupportedException'))),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
  AndroidHaptics: {
    Confirm: 'confirm',
    Context_Click: 'context-click',
    Reject: 'reject',
    Segment_Tick: 'segment-tick',
    Clock_Tick: 'clock-tick',
  },
}));

describe('TickButton', () => {
  it('is busy and disabled while saving', async () => {
    await render(<TickButton label="Mark S01 E02 watched" state="saving" onPress={jest.fn()} />);
    const tick = screen.getByRole('button', { name: 'Mark S01 E02 watched' });
    expect(tick).toBeBusy();
    expect(tick).toBeDisabled();
  });

  it('is an ordinary button otherwise', async () => {
    await render(<TickButton label="Mark S01 E02 watched" onPress={jest.fn()} />);
    const tick = screen.getByRole('button', { name: 'Mark S01 E02 watched' });
    expect(tick).not.toBeBusy();
    expect(tick).toBeEnabled();
  });
});

describe('tickHaptic', () => {
  const os = Platform.OS;
  const version = Platform.Version;
  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
    Object.defineProperty(Platform, 'Version', { value: version, configurable: true });
    jest.clearAllMocks();
  });
  const on = (OS: string, Version: number | string) => {
    Object.defineProperty(Platform, 'OS', { value: OS, configurable: true });
    Object.defineProperty(Platform, 'Version', { value: Version, configurable: true });
  };

  it('is a light impact on iOS', () => {
    on('ios', '27.2');
    tickHaptic();
    expect(Haptics.impactAsync).toHaveBeenCalledWith('light');
  });

  it("uses Confirm from Android 11 and a context click before, and a haptic error doesn't escape", async () => {
    on('android', 30);
    tickHaptic();
    on('android', 29);
    tickHaptic();
    expect((Haptics.performAndroidHapticsAsync as jest.Mock).mock.calls).toEqual([['confirm'], ['context-click']]);
    await Promise.resolve(); // the rejection above is swallowed, not unhandled
  });

  it('selectionHaptic, successHaptic and errorHaptic pick platform and API-safe calls', async () => {
    on('ios', '27.2');
    selectionHaptic();
    successHaptic();
    errorHaptic();
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
    expect((Haptics.notificationAsync as jest.Mock).mock.calls).toEqual([['success'], ['error']]);

    jest.clearAllMocks();
    on('android', 34);
    selectionHaptic();
    on('android', 33);
    selectionHaptic();
    on('android', 30);
    successHaptic();
    errorHaptic();
    on('android', 29);
    successHaptic();
    errorHaptic();
    expect((Haptics.performAndroidHapticsAsync as jest.Mock).mock.calls).toEqual([
      ['segment-tick'],
      ['clock-tick'],
      ['confirm'],
      ['reject'],
      ['context-click'],
    ]);
    expect((Haptics.notificationAsync as jest.Mock).mock.calls).toEqual([['error']]);
    await Promise.resolve();
  });
});
