import { setWatchlist } from '@/lib/actions';
import { selectionHaptic } from '@/lib/haptics';
import { titleWrite, useOutbox } from '@/offline';
import { useTheme } from '@/theme';

import { Button } from './Button';
import { DrawnBookmark } from './Drawn';

/** Watchlist / On watchlist: the bookmark fills and the label rolls at once; the outline is dashed until it's saved. */
export function WatchlistButton({ target, on }: { target: { kind: 'movie' | 'tv'; id: string; title: string }; on: boolean }) {
  const { colors } = useTheme();
  const write = titleWrite(useOutbox(), 'watchlist', target.kind, target.id);
  return (
    <Button
      grow
      kind="quiet"
      title={on ? 'On watchlist' : 'Watchlist'}
      icon={<DrawnBookmark on={on} size={18} color={colors.textPrimary} onColor={colors.accentYours} />}
      saving={write?.status === 'pending'}
      back={write?.status === 'failed'}
      onPress={() => {
        selectionHaptic();
        setWatchlist(target, !on);
      }}
    />
  );
}
