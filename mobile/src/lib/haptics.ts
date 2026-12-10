import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

/**
 * An episode ticked: a light tap on iOS; on Android, the system "confirm"
 * (API 30+) or a context click. expo-haptics throws rather than no-ops for
 * an Android constant newer than the device, hence the version check, and a
 * haptic never fails the action.
 */
export function tickHaptic() {
  const run =
    Platform.OS === 'android'
      ? Haptics.performAndroidHapticsAsync(Number(Platform.Version) >= 30 ? Haptics.AndroidHaptics.Confirm : Haptics.AndroidHaptics.Context_Click)
      : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  void Promise.resolve(run).catch(() => {});
}
