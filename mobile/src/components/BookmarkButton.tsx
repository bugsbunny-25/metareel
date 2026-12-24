import { Pressable, StyleSheet, View } from 'react-native';

import { setWatchlist } from '@/lib/actions';
import { selectionHaptic } from '@/lib/haptics';
import { titleWrite, useOutbox } from '@/offline';
import { useTheme } from '@/theme';

import { DrawnBookmark } from './Drawn';
import { PillFill } from './PillFill';

/** Puts a row's title on the watchlist or takes it off: it fills at once, with a dashed edge until it's saved. */
export function BookmarkButton({ target, on }: { target: { kind: 'movie' | 'tv'; id: string; title: string; poster?: string | null }; on: boolean }) {
  const { colors } = useTheme();
  const saving = titleWrite(useOutbox(), 'watchlist', target.kind, target.id)?.status === 'pending';
  return (
    <Pressable
      onPress={() => {
        selectionHaptic();
        setWatchlist(target, !on);
      }}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={on ? `Remove ${target.title} from your watchlist` : `Add ${target.title} to your watchlist`}
      accessibilityState={{ selected: on, busy: saving }}
      style={({ pressed }) => [styles.quick, { backgroundColor: colors.bgElevated, opacity: pressed ? 0.7 : 1 }]}
    >
      <PillFill on={on} color={colors.accentYours} radius={20} />
      <DrawnBookmark on={on} size={18} color={colors.textPrimary} onColor={colors.accentOn} />
      {saving ? <View style={[StyleSheet.absoluteFill, styles.saving, { borderColor: on ? colors.accentOn : colors.accentYours }]} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  quick: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  saving: { borderRadius: 20, borderWidth: 1.6, borderStyle: 'dashed', pointerEvents: 'none' },
});
