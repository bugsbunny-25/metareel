import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme';

import { DrawnCheck } from './Drawn';

/** P1: a square box whose tick draws itself; dashed until the change is saved. */
export function TickBox({ on, saving, size = 28 }: { on: boolean; saving?: boolean; size?: number }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      {/* The edge is its own layer: Android redraws a rounded view square when it changes. */}
      <View style={[StyleSheet.absoluteFill, { borderRadius: 8, borderCurve: 'continuous', borderWidth: 1.5, borderStyle: saving ? 'dashed' : 'solid', borderColor: on || saving ? colors.accentYours : colors.borderStrong }]} />
      <DrawnCheck on={on} size={Math.round(size * 0.7)} color={colors.accentYours} />
    </View>
  );
}

const styles = StyleSheet.create({ box: { alignItems: 'center', justifyContent: 'center' } });
