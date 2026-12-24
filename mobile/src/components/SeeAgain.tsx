import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { TitleState } from '@/data/title-state';
import { setWatchlist } from '@/lib/actions';
import { selectionHaptic } from '@/lib/haptics';
import { useTheme } from '@/theme';

import { Icon } from './Icon';
import { Text } from './Text';

type Target = { kind: 'movie' | 'tv'; id: string; title: string };

/**
 * A watched title's buttons: whatever comes first (`children`, e.g. Log
 * again) and a ••• that opens "Add to watchlist to see again", which is too
 * rare to sit beside them.
 */
export function SeeAgain({ target, state, children }: { target: Target; state: TitleState; children?: React.ReactNode }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: 8, marginTop: 8 }}>
      <View style={styles.row}>
        {children}
        <Pressable
          onPress={() => setOpen((o) => !o)}
          accessibilityRole="button"
          accessibilityLabel={`More for ${target.title}`}
          accessibilityState={{ expanded: open }}
          style={({ pressed }) => [styles.more, { backgroundColor: colors.bgElevated, opacity: pressed ? 0.7 : 1 }]}
        >
          <Icon name="more" size={20} color={colors.textPrimary} />
        </Pressable>
      </View>
      {open ? (
        <Pressable
          onPress={() => {
            selectionHaptic();
            setWatchlist(target, !state.onWatchlist);
            setOpen(false);
          }}
          accessibilityRole="button"
          style={({ pressed }) => [styles.item, { backgroundColor: colors.bgElevated, opacity: pressed ? 0.7 : 1 }]}
        >
          <Icon name={state.onWatchlist ? 'bookmark-fill' : 'bookmark'} size={18} color={colors.textPrimary} />
          <Text variant="label" style={{ flexShrink: 1 }}>
            {state.onWatchlist ? 'Remove from watchlist' : 'Add to watchlist to see again'}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  more: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 14 },
});
