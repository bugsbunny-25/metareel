import { StyleSheet, View } from 'react-native';

/**
 * Artwork melting into `color` (a #rrggbb token) towards the bottom, so text
 * there never sits on a bright part. A style, not an SVG: that one keeps its
 * first height when its box grows.
 */
export function ArtworkFade({ color, stops }: { color: string; /** [where from the top, how solid], both 0..1. */ stops: readonly (readonly [number, number])[] }) {
  const at = stops.map(([where, solid]) => `${color}${Math.round(solid * 255).toString(16).padStart(2, '0')} ${where * 100}%`);
  return <View style={[styles.fill, { backgroundImage: `linear-gradient(to bottom, ${at.join(', ')})` }]} />;
}

const styles = StyleSheet.create({
  // A pixel over each edge: rounding would leave a line of bare artwork along the bottom.
  fill: { position: 'absolute', top: -1, bottom: -1, left: -1, right: -1, pointerEvents: 'none' },
});
