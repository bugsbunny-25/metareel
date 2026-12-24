import { useIsFocused } from 'expo-router';
import { useEffect } from 'react';
import { type AccessibilityActionEvent, type AccessibilityActionInfo, Pressable, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { ROLL_LINE, rollingIn, useReduceMotion } from '@/lib/motion';
import { useRowOnScreen } from '@/layout/row-visible';
import { outbox, type OutboxItem, retryWrite } from '@/offline';
import { claimWrite } from '@/offline/claims';
import { useTheme } from '@/theme';

import { Text } from './Text';

/**
 * P7: under a control whose change the server refused, "! Didn't save." with
 * Retry and Discard. While it is on screen the floating line leaves this
 * write to it. Nothing for any other write.
 */
export function SaveLine({ item, reason }: { item: OutboxItem | undefined; /** Also say what the server answered. */ reason?: boolean }) {
  const { colors } = useTheme();
  const reduced = useReduceMotion();
  const seen = useRowOnScreen();
  const focused = useIsFocused();
  const id = item?.status === 'failed' ? item.id : null;
  const claims = id != null && seen && focused;
  useEffect(() => (claims ? claimWrite(id) : undefined), [claims, id]);
  if (!item || id == null) return null;
  return (
    <Animated.View entering={rollingIn(ROLL_LINE, true, reduced)}>
      <View style={styles.line}>
        <Text variant="label" style={{ color: colors.deltaDown }}>
          ! Didn&apos;t save.
        </Text>
        <Pressable onPress={() => void retryWrite(id)} accessibilityRole="button" accessibilityLabel={`Retry ${item.label}`} hitSlop={HIT}>
          <Text variant="label" style={styles.link}>
            Retry
          </Text>
        </Pressable>
        <Pressable onPress={() => outbox.discard(id)} accessibilityRole="button" accessibilityLabel={`Discard ${item.label}`} hitSlop={HIT}>
          <Text variant="label" style={{ color: colors.textMuted }}>
            Discard
          </Text>
        </Pressable>
      </View>
      {reason && item.lastError ? <Text variant="caption">{item.lastError}</Text> : null}
    </Animated.View>
  );
}

/** 44 pt targets for the one-line buttons, without making the row taller. */
const HIT = { top: 13, bottom: 13, left: 8, right: 8 };

/** Retry and Discard as actions of the row around a SaveLine: VoiceOver can't reach buttons inside a button. */
export function saveActions(item: OutboxItem | undefined): { accessibilityActions?: AccessibilityActionInfo[]; onAccessibilityAction?: (e: AccessibilityActionEvent) => void } {
  if (item?.status !== 'failed') return {};
  return {
    accessibilityActions: [
      { name: 'retry', label: 'Retry' },
      { name: 'discard', label: 'Discard' },
    ],
    onAccessibilityAction: (e) => {
      if (e.nativeEvent.actionName === 'retry') void retryWrite(item.id);
      if (e.nativeEvent.actionName === 'discard') outbox.discard(item.id);
    },
  };
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 16, rowGap: 4 },
  link: { textDecorationLine: 'underline' },
});
