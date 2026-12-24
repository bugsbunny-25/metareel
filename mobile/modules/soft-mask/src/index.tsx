import { requireNativeView, requireOptionalNativeModule } from 'expo';
import type { ViewProps } from 'react-native';

export type SoftMaskProps = ViewProps & {
  /** Where the children start to show, from the top (0..1 of the height). */
  from: number;
  /** Where they are solid. */
  to: number;
};

/** Fades its children in from the top. Null in Jest and in builds made without it. */
export const SoftMask = requireOptionalNativeModule('SoftMask') ? requireNativeView<SoftMaskProps>('SoftMask') : null;
