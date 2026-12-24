import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { Field } from '@/components/Field';
import { Icon } from '@/components/Icon';
import { LoadError } from '@/components/LoadError';
import { RollCounts } from '@/components/Roll';
import { SaveLine } from '@/components/SaveLine';
import { Text } from '@/components/Text';
import { TickBox } from '@/components/TickBox';
import { createList, listError } from '@/data/lists';
import { countText } from '@/data/list-order';
import { useLists } from '@/data/queries';
import { SheetPage } from '@/layout/SheetPage';
import { setInList } from '@/lib/actions';
import { selectionHaptic } from '@/lib/haptics';
import { inListShown, listWrite, useOutbox } from '@/offline';
import { useTheme } from '@/theme';

/** Which of your lists hold a title: tap one to put it in, tap again to take it out. */
export default function AddToList() {
  const p = useLocalSearchParams<{ kind: 'movie' | 'tv'; id: string; title?: string; poster?: string }>();
  const { colors } = useTheme();
  const lists = useLists({ kind: p.kind, id: p.id });
  const items = useOutbox();
  const target = { kind: p.kind, id: p.id, title: p.title || undefined, poster: p.poster || null };
  const [making, setMaking] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const make = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await createList(name.trim(), { tmdb_kind: p.kind, tmdb_id: p.id });
      setBusy(false);
      setMaking(false);
      setName('');
    } catch (e) {
      setBusy(false);
      setError(listError(e));
    }
  };
  const failed = !lists.data && (lists.isError || lists.fetchStatus === 'paused');
  return (
    <SheetPage title="Add to a list">
      {p.title ? <Text variant="muted">{p.title}</Text> : null}
      <View>
        {failed ? <LoadError message="Couldn't load your lists. They need a connection." busy={lists.isFetching} onRetry={() => lists.refetch()} /> : null}
        {!lists.data && !failed ? <ActivityIndicator color={colors.textMuted} /> : null}
        {(lists.data?.lists ?? []).map((l) => {
          const server = !!l.contains;
          const on = inListShown(items, l.id, p.kind, p.id, server);
          const write = listWrite(items, l.id, p.kind, p.id);
          return (
            <View key={l.id}>
              <Pressable
                onPress={() => {
                  selectionHaptic();
                  setInList(l, target, !on);
                }}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on, busy: write?.status === 'pending' }}
                accessibilityLabel={l.name}
                style={({ pressed }) => [styles.row, { opacity: pressed ? 0.7 : 1 }]}
              >
                <View style={{ flex: 1 }}>
                  <Text variant="label" numberOfLines={2}>
                    {l.name}
                  </Text>
                  <RollCounts text={countText(l.title_count + Number(on) - Number(server))} variant="muted" num />
                </View>
                <TickBox on={on} saving={write?.status === 'pending'} />
              </Pressable>
              <SaveLine item={write} reason />
            </View>
          );
        })}
        {making ? (
          <View style={{ gap: 12, paddingTop: 12 }}>
            <Field label="Name" value={name} onChangeText={setName} maxLength={100} autoFocus placeholder="Bank holiday films" returnKeyType="done" onSubmitEditing={() => void make()} />
            {error ? (
              <Text style={{ color: colors.deltaDown }} accessibilityLiveRegion="polite">
                ! {error}
              </Text>
            ) : null}
            <Button title="Make list" busy={busy} disabled={!name.trim()} onPress={() => void make()} />
          </View>
        ) : lists.data ? (
          <Pressable onPress={() => setMaking(true)} accessibilityRole="button" style={({ pressed }) => [styles.row, { opacity: pressed ? 0.7 : 1 }]}>
            <Icon name="plus" size={20} color={colors.textPrimary} />
            <Text variant="label">New list</Text>
          </Pressable>
        ) : null}
      </View>
    </SheetPage>
  );
}

const styles = StyleSheet.create({ row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 60, paddingVertical: 8 } });
