import { AccessibilityInfo } from 'react-native';

/** Says something to VoiceOver or TalkBack, after what it is already saying. */
export function announce(text: string) {
  AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true });
}
