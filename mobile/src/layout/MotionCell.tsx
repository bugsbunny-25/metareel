import { createContext, type PropsWithChildren, use } from 'react';
import type { ViewProps } from 'react-native';
import Animated from 'react-native-reanimated';

import { arriving, leaving, reflow, reflowAfterLeave, useReduceMotion } from '@/lib/motion';

/** Which rows may move now: from useFollow or useListChanges. */
export type CellMotion = { leaving: ReadonlySet<string>; arrived?: ReadonlySet<string>; moving: boolean };

export const STILL: CellMotion = { leaving: new Set(), moving: false };
export const MotionCells = createContext<CellMotion>(STILL);

/**
 * One row that can slide to a new place, leave sideways (P4) or arrive (P5),
 * but only while a change is being played: sorting, filtering and scrolling a
 * row in or out of a list's window never animate.
 */
export function MotionRow({ id, motion, children, style, onLayout }: PropsWithChildren<{ id: string; motion: CellMotion } & Pick<ViewProps, 'style' | 'onLayout'>>) {
  const reduced = useReduceMotion();
  return (
    <Animated.View
      onLayout={onLayout}
      style={style}
      layout={motion.moving ? (motion.leaving.size ? reflowAfterLeave : reflow) : undefined}
      entering={motion.arrived?.has(id) ? arriving(reduced) : undefined}
      exiting={motion.leaving.has(id) ? leaving(reduced) : undefined}
    >
      {children}
    </Animated.View>
  );
}

/** A FlatList's CellRendererComponent, for items with a `key`, inside <MotionCells value={…}>. */
export function MotionCell({ item, ...props }: Pick<ViewProps, 'children' | 'style' | 'onLayout'> & { item: { key: string } }) {
  return <MotionRow id={item.key} motion={use(MotionCells)} {...props} />;
}
