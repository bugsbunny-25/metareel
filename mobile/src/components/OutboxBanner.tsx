import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { flushOutbox, outbox, type OutboxKind, useOutbox } from '@/offline';
import { useTheme } from '@/theme';

import { Text } from './Text';

/** How long a write may be on its first attempt before the banner says it's waiting. */
export const BANNER_GRACE_MS = 1200;

/**
 * True once the oldest queued write has waited `graceMs`, and from then on
 * until the queue drains: when one overdue write is sent and the next is
 * still queued, the banner stays rather than blinking out and back.
 */
function useOverdue(oldest: number | undefined, graceMs = BANNER_GRACE_MS) {
  // A write left from before the app was closed is overdue from the first frame.
  const [due, setDue] = useState(() => oldest !== undefined && oldest + graceMs <= Date.now());
  // The queue drained: the next write gets its grace period again.
  if (oldest === undefined && due) setDue(false);
  useEffect(() => {
    if (oldest === undefined || due) return;
    const t = setTimeout(() => setDue(true), Math.max(0, oldest + graceMs - Date.now()));
    return () => clearTimeout(t);
  }, [oldest, graceMs, due]);
  return due && oldest !== undefined;
}

/**
 * What hasn't reached the server yet: a quiet line while writes are queued,
 * and each one the server refused, with Retry and Discard.
 *
 * A healthy online write is sent in well under a second and its control
 * shows it as pending meanwhile, so the "waiting to sync" line appears only
 * once a write has waited BANNER_GRACE_MS or an attempt has failed (offline,
 * a 5xx); otherwise it would flash and push the screen down on every tap.
 * Refused writes show at once.
 */
export function OutboxBanner({ kinds }: { kinds?: OutboxKind[] }) {
  const { colors, radius } = useTheme();
  const items = useOutbox().filter((i) => !kinds || kinds.includes(i.kind));
  const pending = items.filter((i) => i.status === 'pending');
  const failed = items.filter((i) => i.status === 'failed');
  const oldest = pending.length ? Math.min(...pending.map((i) => i.createdAt)) : undefined;
  const overdue = useOverdue(oldest);
  const waiting = overdue || pending.some((i) => i.attempts > 0);
  if (!(waiting && pending.length) && !failed.length) return null;
  return (
    <View style={{ gap: 8 }}>
      {waiting && pending.length ? (
        <Pressable
          onPress={() => void flushOutbox({ force: true })}
          accessibilityRole="button"
          accessibilityHint="Tries to send them now"
          style={[styles.box, { backgroundColor: colors.bgSurface, borderRadius: radius.panel, borderCurve: 'continuous' }]}
        >
          <Text variant="label">
            {pending.length === 1 ? '1 change' : `${pending.length} changes`} waiting to sync
          </Text>
          <Text variant="muted" numberOfLines={2}>
            {pending.map((i) => i.label).join(', ')}
            {pending[0].lastError ? ` · ${pending[0].lastError}` : ''}
          </Text>
        </Pressable>
      ) : null}
      {failed.map((i) => (
        <View key={i.id} style={[styles.box, { backgroundColor: colors.bgSurface, borderRadius: radius.panel, borderCurve: 'continuous' }]}>
          <Text variant="label" style={{ color: colors.deltaDown }}>
            Couldn&apos;t sync {i.label}
          </Text>
          {i.lastError ? <Text variant="muted">{i.lastError}</Text> : null}
          <View style={styles.actions}>
            <Pressable onPress={() => void outbox.retry(i.id)} accessibilityRole="button" style={styles.action}>
              <Text variant="label">Retry</Text>
            </Pressable>
            <Pressable onPress={() => outbox.discard(i.id)} accessibilityRole="button" style={styles.action}>
              <Text variant="label" style={{ color: colors.deltaDown }}>
                Discard
              </Text>
            </Pressable>
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { padding: 14, gap: 4 },
  actions: { flexDirection: 'row', gap: 20, marginTop: 4 },
  action: { minHeight: 44, justifyContent: 'center' },
});
