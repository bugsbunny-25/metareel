import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';

import { unwrap } from '@/api/client';
import { api } from '@/auth/session';
import { Button } from '@/components/Button';
import { FoldRow } from '@/components/FoldRow';
import { LoadError } from '@/components/LoadError';
import { RollCounts } from '@/components/Roll';
import { Text } from '@/components/Text';
import { useAccount } from '@/data/queries';
import { announce } from '@/lib/announce';
import { errorHaptic } from '@/lib/haptics';
import { useListChanges } from '@/lib/list-changes';
import { deviceLabel } from '@/lib/device-label';
import { bounded } from '@/offline/settle';
import { queryClient } from '@/query/client';
import { useTheme } from '@/theme';

type Session = NonNullable<NonNullable<ReturnType<typeof useAccount>['data']>['sessions']>[number];
const NO_SESSIONS: Session[] = [];
const SESSIONS = { key: (s: Session) => String(s.id), fold: true };

const plural = (n: number) => `${n} ${n === 1 ? 'session' : 'sessions'}`;
/** Signs one other session out, or (others) every session but this one. */
async function endSessions(which: number | 'others'): Promise<{ ended?: number } | undefined> {
  if (which === 'others') return unwrap(await api.DELETE('/api/v1/me/sessions'));
  unwrap(await api.DELETE('/api/v1/me/sessions/{id}', { params: { path: { id: which } } }));
  return undefined;
}
const errorText = (e: unknown) => (e instanceof Error && e.message ? e.message : 'It needs a connection to your server.');
const day = (ts?: string) => (ts ? new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/**
 * Where you're signed in (the web's Settings): each session by the name its
 * device gave, with a way to sign the others out one by one or all at once.
 * This phone's own session ends with Sign out at the foot of Settings.
 */
export function SessionList() {
  const { colors } = useTheme();
  const account = useAccount();
  // The session being signed out ('others' for all of them), so its button spins.
  const [ending, setEnding] = useState<number | 'others' | null>(null);
  const sessions = account.data?.sessions ?? NO_SESSIONS;
  const others = sessions.filter((s) => !s.current);
  const { shown, motion } = useListChanges(sessions, SESSIONS);

  async function run(which: number | 'others', done: (r?: { ended?: number }) => string) {
    setEnding(which);
    try {
      const r = await endSessions(which);
      // The row leaving says it; a dialog would only cover it.
      announce(done(r));
      // Until the list has dropped it, or its button would come back for a moment.
      await bounded(queryClient.invalidateQueries({ queryKey: ['account'] }));
    } catch (e) {
      errorHaptic();
      Alert.alert("Couldn't sign it out", errorText(e));
    }
    // After the try, not in a finally: the React Compiler skips a function with one.
    setEnding(null);
  }

  const endOne = (s: (typeof sessions)[number]) =>
    Alert.alert(`Sign out ${deviceLabel(s)}?`, 'It will have to sign in again.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void run(s.id!, () => `Signed out ${deviceLabel(s)}.`) },
    ]);
  const endOthers = () =>
    Alert.alert(
      'Sign out everywhere else?',
      `This signs out ${plural(others.length)}, including other apps signed in to your account. You stay signed in here.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign out others', style: 'destructive', onPress: () => void run('others', (r) => `Signed out ${plural(r?.ended ?? others.length)}.`) },
      ],
    );

  if (!account.data) {
    return account.isError ? (
      <LoadError message="Couldn't load your sessions." busy={account.isFetching} onRetry={() => account.refetch()} />
    ) : (
      <ActivityIndicator color={colors.textMuted} />
    );
  }
  return (
    <View style={{ gap: 4 }}>
      <RollCounts variant="muted" num text={`${plural(sessions.length)} active`} />
      {shown.map((s) => {
        const name = deviceLabel(s);
        const detail = [s.current ? 'Active now' : `Last active ${day(s.last_seen_at)}`, `signed in ${day(s.created_at)}`].join(' · ');
        return (
          <FoldRow key={s.id} id={String(s.id)} motion={motion} gap={4}>
          <View style={styles.row}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text numberOfLines={1}>
                {name}
                {s.current ? <Text variant="label" style={{ color: colors.accentYours }}>{'  This device'}</Text> : null}
              </Text>
              <Text variant="caption" numberOfLines={1}>
                {detail}
              </Text>
            </View>
            {s.current ? null : ending === s.id ? (
              <ActivityIndicator color={colors.textMuted} style={styles.end} />
            ) : (
              <Pressable
                onPress={() => endOne(s)}
                disabled={ending !== null}
                accessibilityRole="button"
                accessibilityLabel={`Sign out ${name}`}
                hitSlop={6}
                style={({ pressed }) => [styles.end, { backgroundColor: colors.bgElevated, opacity: ending !== null ? 0.5 : pressed ? 0.7 : 1 }]}
              >
                <Text variant="label">Sign out</Text>
              </Pressable>
            )}
          </View>
          </FoldRow>
        );
      })}
      {others.length > 1 ? (
        <Button kind="quiet" title="Sign out everywhere else" busy={ending === 'others'} disabled={ending !== null} onPress={endOthers} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52 },
  end: { minHeight: 36, minWidth: 84, paddingHorizontal: 14, borderRadius: 18, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
});
