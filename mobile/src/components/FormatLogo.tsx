import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';

import { useAuthenticatedSource } from './AuthenticatedImage';

/**
 * A premium format's or disc's logo on a dark plate (logos are often white,
 * and the plate keeps them legible in the light theme too), like the web's
 * FormatBadge. The logo route needs the session, so the token goes with the
 * request; "mono" draws a dark logo white. Nothing when it has no logo or the
 * image fails (until the endpoint changes), so the label alone stands.
 */
export function FormatLogo({ url, mono, height = 14, maxWidth = 64, align = 'center' }: { url?: string | null; mono?: boolean; height?: number; maxWidth?: number; align?: 'center' | 'left' }) {
  const src = useAuthenticatedSource(url);
  if (!src) return null;
  return (
    <View style={[styles.plate, { height: height + 8 }, align === 'left' && { paddingHorizontal: 0 }]} accessible={false}>
      <Image
        source={src.source}
        style={{ height, width: maxWidth }}
        tintColor={mono ? '#ffffff' : undefined}
        contentFit="contain"
        contentPosition={align}
        cachePolicy="disk"
        onError={src.onError}
      />
    </View>
  );
}

/** Whether a format has a logo the plate can show. */
export const hasLogo = (f: { logo_url?: string | null }) => !!f.logo_url;

const styles = StyleSheet.create({
  plate: { paddingHorizontal: 6, borderRadius: 8, borderCurve: 'continuous', backgroundColor: '#161618', alignItems: 'center', justifyContent: 'center' },
});
