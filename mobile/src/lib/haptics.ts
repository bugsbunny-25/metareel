import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

function fire(run: Promise<void>) {
  void Promise.resolve(run).catch(() => {});
}

const androidApi = () => Number(Platform.Version);

/**
 * An episode ticked: a light tap on iOS; on Android, the system "confirm"
 * (API 30+) or a context click. expo-haptics throws rather than no-ops for
 * an Android constant newer than the device, hence the version check, and a
 * haptic never fails the action.
 */
export function tickHaptic() {
  fire(
    Platform.OS === 'android'
      ? Haptics.performAndroidHapticsAsync(androidApi() >= 30 ? Haptics.AndroidHaptics.Confirm : Haptics.AndroidHaptics.Context_Click)
      : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light),
  );
}

/** A discrete value changed (rating half-star, like, quick watchlist toggle). */
export function selectionHaptic() {
  fire(
    Platform.OS === 'android'
      ? Haptics.performAndroidHapticsAsync(androidApi() >= 34 ? Haptics.AndroidHaptics.Segment_Tick : Haptics.AndroidHaptics.Clock_Tick)
      : Haptics.selectionAsync(),
  );
}

/** A watch saved or barcode read. */
export function successHaptic() {
  fire(
    Platform.OS === 'android'
      ? Haptics.performAndroidHapticsAsync(androidApi() >= 30 ? Haptics.AndroidHaptics.Confirm : Haptics.AndroidHaptics.Context_Click)
      : Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
  );
}

/** A rejected write or form validation error. */
export function errorHaptic() {
  fire(
    Platform.OS === 'android' && androidApi() >= 30
      ? Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Reject)
      : Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error),
  );
}
