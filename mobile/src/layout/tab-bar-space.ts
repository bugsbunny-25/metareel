import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useNoticeSpace } from './notice-space';
import { useWindowClass } from './window-class';

/** Height of Android's floating tab bar. */
export const TAB_BAR_HEIGHT = 56;

/** How far the floating bar sits above the bottom of the window: clear of the gesture handle or buttons. */
export function useTabBarBottom(): number {
  return Math.max(useSafeAreaInsets().bottom, 12) + 12;
}

/**
 * Extra bottom padding for a scroll view inside the tabs. On phones Android's
 * bar floats over the content, so the last item needs room to scroll clear of
 * it. iOS insets for its own bar, and the rail covers nothing. While the
 * floating notice shows (OutboxNotice), its height too.
 */
export function useTabBarSpace(): number {
  const bottom = useTabBarBottom();
  const compact = useWindowClass() === 'compact';
  const notice = useNoticeSpace();
  return notice + (process.env.EXPO_OS === 'android' && compact ? bottom + TAB_BAR_HEIGHT : 0);
}
