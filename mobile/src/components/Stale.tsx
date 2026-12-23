import type { PropsWithChildren } from 'react';
import { View } from 'react-native';

import { SKELETON_DELAY, useDelayed } from '@/lib/motion';

/** P10: what was here stays until the new content is ready, dimmed once that takes a while. It never moves. */
export function Stale({ stale, children }: PropsWithChildren<{ stale: boolean }>) {
  const dim = useDelayed(stale, SKELETON_DELAY);
  return (
    <View style={{ opacity: dim ? 0.45 : 1 }} aria-busy={stale}>
      {children}
    </View>
  );
}
