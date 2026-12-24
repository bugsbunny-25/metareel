import { createContext, type ReactElement, type ReactNode, type Ref, use, useImperativeHandle } from 'react';
import { type FlatListProps, useWindowDimensions, type ViewProps } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  type FrameInfo,
  scrollTo,
  type SharedValue,
  useAnimatedRef,
  useAnimatedStyle,
  useFrameCallback,
  useScrollOffset,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { selectionHaptic, tickHaptic } from '@/lib/haptics';
import { duration, easeOutWorklet, useReduceMotion } from '@/lib/motion';

import { MotionCells, MotionRow } from './MotionCell';

// A list whose rows can be dragged to another place by a handle. Every row has the same height, so
// where a row lands is one division, and rows outside the list's window need no measuring.

type Drag = {
  /** The row being dragged, and where it would land; -1 while none is. */
  from: SharedValue<number>;
  over: SharedValue<number>;
  /** How far it has moved. */
  y: SharedValue<number>;
  height: number;
};
const DragContext = createContext<{ drag: Drag; start: (index: number) => void; pan: SharedValue<{ dy: number; at: number }>; begin: (index: number, at: number) => void; end: () => void } | null>(null);

/** How near the top or bottom of the window the finger starts the list scrolling, and how fast. */
const EDGE = 110;
const SPEED = 9;

/** Where a row dragged by `y` lands. */
export function landing(from: number, y: number, height: number, count: number): number {
  'worklet';
  return Math.max(0, Math.min(count - 1, from + Math.round(y / height)));
}

/** How far a row at `index` steps aside while the one at `from` is over `over`. */
export function aside(index: number, from: number, over: number, height: number): number {
  'worklet';
  if (from < 0 || index === from) return 0;
  if (index > from && index <= over) return -height;
  if (index < from && index >= over) return height;
  return 0;
}

export type DragListHandle = { scrollToTop: () => void };

export function DragList<T extends { key: string }>({
  rows,
  rowHeight,
  onMove,
  handle,
  header,
  ...rest
}: Omit<FlatListProps<T>, 'data' | 'CellRendererComponent' | 'ListHeaderComponent' | 'getItemLayout'> & {
  rows: T[];
  rowHeight: number;
  onMove: (from: number, to: number) => void;
  header: ReactElement;
  handle?: Ref<DragListHandle>;
}) {
  const ref = useAnimatedRef<Animated.FlatList<T>>();
  const offset = useScrollOffset(ref as never);
  const { height: screen } = useWindowDimensions();
  const from = useSharedValue(-1);
  const over = useSharedValue(-1);
  const y = useSharedValue(0);
  const pan = useSharedValue({ dy: 0, at: 0 });
  const startOffset = useSharedValue(0);
  const count = rows.length;
  const drag: Drag = { from, over, y, height: rowHeight };

  useImperativeHandle(handle, () => ({ scrollToTop: () => (ref.current as { scrollToOffset?: (o: { offset: number; animated: boolean }) => void } | null)?.scrollToOffset?.({ offset: 0, animated: true }) }));

  const frame = useFrameCallback((_: FrameInfo) => {
    'worklet';
    if (from.get() < 0) return;
    const { dy, at } = pan.get();
    // Near an edge the list scrolls on under the finger.
    const by = at < EDGE + 60 ? -SPEED : at > screen - EDGE ? SPEED : 0;
    if (by && (by > 0 ? over.get() < count - 1 : over.get() > 0)) scrollTo(ref, 0, Math.max(0, offset.get() + by), false);
    y.set(dy + offset.get() - startOffset.get());
    over.set(landing(from.get(), y.get(), rowHeight, count));
  }, false);

  const begin = (index: number, at: number) => {
    'worklet';
    from.set(index);
    over.set(index);
    y.set(0);
    pan.set({ dy: 0, at });
    startOffset.set(offset.get());
  };
  const drop = (a: number, b: number) => {
    frame.setActive(false);
    if (a !== b) {
      tickHaptic();
      onMove(a, b);
    }
    // With the rows in their new places, nothing is out of its own any more.
    requestAnimationFrame(() => {
      from.set(-1);
      over.set(-1);
      y.set(0);
    });
  };
  // Not `frame` itself in the worklet: what a worklet holds is frozen, and it couldn't start again.
  const stop = () => frame.setActive(false);
  const end = () => {
    'worklet';
    const a = from.get();
    if (a < 0) return;
    const b = over.get();
    scheduleOnRN(stop);
    y.set(
      withTiming((b - a) * rowHeight, { duration: duration.fast, easing: easeOutWorklet }, () => {
        scheduleOnRN(drop, a, b);
      }),
    );
  };
  const start = (_index: number) => {
    selectionHaptic();
    frame.setActive(true);
  };

  return (
    <DragContext value={{ drag, start, pan, begin, end }}>
      <Animated.FlatList
        {...rest}
        ref={ref}
        data={rows}
        keyExtractor={(r: T) => r.key}
        CellRendererComponent={DragCell as never}
        ListHeaderComponent={header}
      />
    </DragContext>
  );
}

/** One row: it follows the finger or steps aside for the one that does, and can still leave or arrive (MotionRow). */
function DragCell({ item, index, children, style, onLayout }: Pick<ViewProps, 'style' | 'onLayout'> & { item: { key: string }; index: number; children: ReactNode }) {
  const { drag } = use(DragContext)!;
  const motion = use(MotionCells);
  const reduced = useReduceMotion();
  const { from, over, y, height } = drag;
  const place = useAnimatedStyle(() => {
    const a = from.get();
    if (a < 0) return { transform: [{ translateY: 0 }, { scale: 1 }], zIndex: 0 };
    if (a === index) return { transform: [{ translateY: y.get() }, { scale: reduced ? 1 : 1.02 }], zIndex: 10 };
    const to = aside(index, a, over.get(), height);
    return { transform: [{ translateY: reduced ? to : withTiming(to, { duration: duration.base, easing: easeOutWorklet }) }, { scale: 1 }], zIndex: 0 };
  });
  return (
    <Animated.View onLayout={onLayout} style={[style, place]}>
      <MotionRow id={item.key} motion={motion}>
        {children}
      </MotionRow>
    </Animated.View>
  );
}

/** The handle that drags its row: hold it, then move. */
export function DragHandle({ index, children }: { index: number; children: ReactElement }) {
  const { start, pan, begin, end } = use(DragContext)!;
  const gesture = usePanGesture({
    // Short: the handle does nothing else, but a flick that starts on it still scrolls.
    activateAfterLongPress: 120,
    onActivate: (e) => {
      'worklet';
      begin(index, e.absoluteY);
      scheduleOnRN(start, index);
    },
    onUpdate: (e) => {
      'worklet';
      pan.set({ dy: e.translationY, at: e.absoluteY });
    },
    onFinalize: () => {
      'worklet';
      end();
    },
  });
  return <GestureDetector gesture={gesture}>{children}</GestureDetector>;
}
