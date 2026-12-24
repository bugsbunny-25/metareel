import { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, ReduceMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { setNoticeSpace } from '@/layout/notice-space';
import { TAB_BAR_HEIGHT, useTabBarBottom } from '@/layout/tab-bar-space';
import { useWindowClass } from '@/layout/window-class';
import { announce } from '@/lib/announce';
import { flushOutbox, outbox, retryWrite, useOutbox } from '@/offline';
import { useClaimedWrites } from '@/offline/claims';
import { useOverdue } from '@/offline/save-state';
import { useUndoLine } from '@/offline/undo';
import { useTheme } from '@/theme';

import { Text } from './Text';
import { UndoRow, useStackedLine } from './UndoRow';

/** The height of iOS's own tab bar, above the home indicator. */
const IOS_TAB_BAR = 49;
const GAP = 10;

const arrive = FadeIn.duration(220).reduceMotion(ReduceMotion.Never);
const depart = FadeOut.duration(160).reduceMotion(ReduceMotion.Never);

/**
 * P9: what hasn't reached the server yet, on a line floating above the tabs
 * so it never moves the page: how many changes wait, or a refused one whose
 * own row isn't on screen, with Retry and Discard. What you just did, with
 * Undo, is its bottom row: the box grows upwards, so Undo stays where it is
 * when a change starts to wait.
 *
 * A healthy online write is sent in well under a second and its control
 * shows it as saving meanwhile, so "waiting to sync" appears only once a
 * write has waited WAITING_AFTER_MS or an attempt has failed (offline, a 5xx).
 */
export function OutboxNotice() {
  const { colors, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const barBottom = useTabBarBottom();
  const compact = useWindowClass() === 'compact';
  const claimed = useClaimedWrites();
  const items = useOutbox();
  const pending = items.filter((i) => i.status === 'pending');
  const failed = items.filter((i) => i.status === 'failed' && !claimed.has(i.id));
  const overdue = useOverdue(pending.length ? Math.min(...pending.map((i) => i.createdAt)) : undefined);
  const waiting = pending.length > 0 && (overdue || pending.some((i) => i.attempts > 0));
  const line = useUndoLine();
  const stacked = useStackedLine();
  const shown = waiting || failed.length > 0 || !!line;

  // Said once, when it starts to wait. A refusal is announced as it happens (offline/index.ts).
  useEffect(() => {
    if (waiting) announce('Waiting to sync');
  }, [waiting]);
  useEffect(() => {
    if (!shown) setNoticeSpace(0);
  }, [shown]);
  useEffect(() => () => setNoticeSpace(0), []);

  if (!shown) return null;
  const bottom = !compact ? insets.bottom + 12 : process.env.EXPO_OS === 'android' ? barBottom + TAB_BAR_HEIGHT + GAP : insets.bottom + IOS_TAB_BAR + GAP;
  const surface = { backgroundColor: scheme === 'dark' ? colors.bgElevated : colors.bgSurface, borderColor: colors.borderSubtle };
  const first = failed[0];
  return (
    <View style={[styles.dock, { bottom, paddingLeft: insets.left + 16, paddingRight: insets.right + 16 }]}>
      <Animated.View
        entering={arrive}
        exiting={depart}
        onLayout={(e) => setNoticeSpace(Math.round(e.nativeEvent.layout.height) + GAP)}
        style={[styles.box, surface]}
      >
        {first ? (
          <View key={stacked ? 'stacked' : 'row'} style={stacked ? styles.stacked : styles.row}>
            <Text variant="label" numberOfLines={stacked ? 3 : 2} style={stacked ? styles.wide : styles.text}>
              <Text variant="label" style={{ color: colors.deltaDown }}>
                ! Didn&apos;t save
              </Text>{' '}
              {first.label}
              {failed.length > 1 ? ` and ${failed.length - 1} more` : ''}
            </Text>
            <Pressable onPress={() => void retryWrite(first.id)} accessibilityRole="button" accessibilityLabel={`Retry ${first.label}`} style={styles.action}>
              <Text variant="label" style={styles.link}>
                Retry
              </Text>
            </Pressable>
            <Pressable onPress={() => outbox.discard(first.id)} accessibilityRole="button" accessibilityLabel={`Discard ${first.label}`} style={styles.action}>
              <Text variant="label" style={{ color: colors.textMuted }}>
                Discard
              </Text>
            </Pressable>
          </View>
        ) : null}
        {waiting ? (
          <Pressable onPress={() => void flushOutbox({ force: true })} accessibilityRole="button" accessibilityHint="Tries to send them now" style={styles.row}>
            <Text variant="label" style={styles.text}>
              {pending.length === 1 ? '1 change' : `${pending.length} changes`} waiting to sync
            </Text>
          </Pressable>
        ) : null}
        {line ? <UndoRow key={line.id} line={line} /> : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Touches beside the line reach the page under it.
  dock: { position: 'absolute', left: 0, right: 0, zIndex: 1, alignItems: 'center', pointerEvents: 'box-none' },
  box: { width: '100%', maxWidth: 480, borderRadius: 14, borderCurve: 'continuous', borderWidth: 1, paddingHorizontal: 14, boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4)' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 46 },
  text: { flex: 1, paddingVertical: 8 },
  stacked: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 24, paddingBottom: 6 },
  wide: { width: '100%', paddingTop: 8 },
  action: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  link: { textDecorationLine: 'underline' },
});
