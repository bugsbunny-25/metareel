import { AccessibilityInfo, type HostInstance } from 'react-native';

// When a finished row leaves its list, the screen reader's focus would fall
// back to the top of the page. Each row's tick registers here under its row's
// key, so focus can go to the next one instead.
const targets = new Map<string, HostInstance>();

/** A ref callback for the control that takes focus when the row before it leaves. */
export const rowFocusRef = (key: string | undefined) => (node: HostInstance | null) => {
  if (!key || !node) return;
  targets.set(key, node);
  return () => {
    if (targets.get(key) === node) targets.delete(key);
  };
};

/** The rows to try, nearest first, when `key` leaves: those after it, then those before it. */
export function focusOrder(keys: readonly string[], key: string): string[] {
  const at = keys.indexOf(key);
  if (at < 0) return [];
  return [...keys.slice(at + 1), ...keys.slice(0, at).reverse()];
}

/** Moves the screen reader (if one is on) to the first of these rows that is on screen. */
export async function focusRow(keys: readonly string[]) {
  if (!(await AccessibilityInfo.isScreenReaderEnabled())) return;
  const node = keys.map((k) => targets.get(k)).find(Boolean);
  if (node) AccessibilityInfo.sendAccessibilityEvent(node, 'focus');
}
