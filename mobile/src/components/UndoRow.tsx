import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { selectionHaptic } from '@/lib/haptics';
import { undo, type UndoLine } from '@/offline/undo';
import { useTheme } from '@/theme';

import { Text } from './Text';

/** How long Undo is offered. */
export const UNDO_MS = 6000;

/** Above this text size a floating line's words take its whole width, with the buttons under them. */
export const useStackedLine = () => useWindowDimensions().fontScale > 1.3;

/** Whether VoiceOver or TalkBack is on. */
function useScreenReader() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((v) => live && setOn(v));
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', setOn);
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  return on;
}

/**
 * What you just did, with Undo (or what the line asks), for UNDO_MS. The clock stops while a keyboard
 * is on the button. With a screen reader on it never runs: the app can't tell
 * where its cursor is, and finding the line takes longer; Dismiss puts it away.
 */
export function UndoRow({ line }: { line: UndoLine }) {
  const { colors } = useTheme();
  const reader = useScreenReader();
  const stacked = useStackedLine();
  const [focused, setFocused] = useState(false);
  const left = useRef(UNDO_MS);
  const held = reader || focused;
  useEffect(() => {
    if (held) return;
    const since = Date.now();
    const t = setTimeout(() => undo.dismiss(line.id), left.current);
    return () => {
      clearTimeout(t);
      left.current = Math.max(0, left.current - (Date.now() - since));
    };
  }, [held, line.id]);
  return (
    <View key={stacked ? 'stacked' : 'row'} style={stacked ? styles.stacked : styles.row}>
      <Text variant="label" numberOfLines={2} style={stacked ? styles.wide : styles.text}>
        {line.text}
      </Text>
      <Pressable
        onPress={() => {
          selectionHaptic();
          undo.press();
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        accessibilityRole="button"
        accessibilityLabel={line.action ?? `Undo: ${line.text}`}
        style={styles.action}
      >
        <Text variant="label" style={styles.link}>
          {line.action ?? 'Undo'}
        </Text>
      </Pressable>
      {reader ? (
        <Pressable onPress={() => undo.dismiss(line.id)} accessibilityRole="button" style={styles.action}>
          <Text variant="label" style={{ color: colors.textMuted }}>
            Dismiss
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 46 },
  text: { flex: 1, paddingVertical: 8 },
  stacked: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 24, paddingBottom: 6 },
  wide: { width: '100%', paddingTop: 8 },
  action: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  link: { textDecorationLine: 'underline' },
});
