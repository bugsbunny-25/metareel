import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { Platform, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';

export type GestureExclusionProps = Omit<ViewProps, 'children'> & {
  /** Whether Android's edge-to-edge back gesture is excluded over this view's bounds. */
  enabled?: boolean;
  style?: StyleProp<ViewStyle>;
};

const NativeGestureExclusion =
  Platform.OS === 'android' && requireOptionalNativeModule('GestureExclusion')
    ? requireNativeView<GestureExclusionProps>('GestureExclusion')
    : null;

/**
 * Non-interactive Android leaf view that excludes its bounds from the OS's
 * edge-to-edge back gesture (API 29+, up to Android's 200 dp per-edge budget).
 * Renders nothing on iOS, web, Jest, or builds that don't include the native module.
 */
export function GestureExclusion({ enabled = true, style, ...rest }: GestureExclusionProps) {
  if (!NativeGestureExclusion) return null;
  return (
    <NativeGestureExclusion
      enabled={enabled}
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no"
      style={style}
      {...rest}
    />
  );
}
