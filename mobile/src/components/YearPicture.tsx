import type { ComponentProps, ComponentRef, Ref } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import type { YearPicture as Facts } from '@/data/year-picture';
import { tmdbImage } from '@/lib/format';
import { fonts, pictureColors as c, tabularNums } from '@/theme';

export type Shape = 'tall' | 'square';
/** Laid out at this size whatever the screen, then shown scaled and saved at three times it. */
export const PICTURE = { tall: { width: 360, height: 640 }, square: { width: 360, height: 360 } } as const;

const GAP = 8;
const T = ({ style, ...p }: ComponentProps<typeof Text>) => <Text allowFontScaling={false} numberOfLines={1} {...p} style={[styles.text, style]} />;

/**
 * The picture itself. It looks the same on every phone: a fixed size, its own
 * dark colours, and text that ignores the font size setting. React Native's
 * own Image, whose bitmaps can be drawn into a file on Android.
 */
export function YearPicture({ ref, facts, year, name, shape, onPoster }: { ref: Ref<ComponentRef<typeof View>>; facts: Facts; year: number; name?: string; shape: Shape; onPoster: (path: string) => void }) {
  const tall = shape === 'tall';
  const posters = facts.posters;
  const pad = tall ? 28 : 24;
  const room = 360 - pad * 2;
  // Tall, with four: one large and three small beside it, together as wide as the text.
  const small = (room - GAP - (GAP * 2) / 1.5) / 4;
  const collage = tall && posters.length === 4;
  const across = tall ? Math.min((room - GAP * (posters.length - 1)) / posters.length, 200) : (room - GAP * 3) / 4;
  const art = (p: string, w: number) => <Image key={p} source={{ uri: tmdbImage(p, 'w500')! }} onLoadEnd={() => onPoster(p)} style={[styles.poster, { width: w, height: w * 1.5 }]} />;
  return (
    <View ref={ref} collapsable={false} style={[PICTURE[shape], styles.picture, { padding: pad, justifyContent: 'space-between' }]}>
      <View>
        <T style={styles.kicker}>{(name ? `${name}’s ${year} in metareel` : `${year} in metareel`).toUpperCase()}</T>
        <T style={tall ? styles.hoursTall : styles.hours} adjustsFontSizeToFit>
          {facts.hours}
        </T>
        <T style={styles.hoursLabel}>{facts.hoursLabel}</T>
      </View>
      {posters.length ? (
        <View style={styles.posters}>
          {collage ? (
            <>
              {art(posters[0], room - GAP - small)}
              <View style={{ gap: GAP }}>{posters.slice(1).map((p) => art(p, small))}</View>
            </>
          ) : (
            posters.map((p) => art(p, across))
          )}
        </View>
      ) : null}
      <View style={{ gap: tall ? 12 : 6 }}>
        <View style={{ flexDirection: 'row' }}>
          {facts.numbers.map((n) => (
            <View key={n.label} style={{ flex: 1 }}>
              <T style={styles.number}>{n.value}</T>
              <T style={styles.label}>{n.label}</T>
            </View>
          ))}
        </View>
        {facts.most ? <T style={styles.most}>Most watched: {facts.most}</T> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  picture: { backgroundColor: c.bgSurface, backgroundImage: `linear-gradient(170deg, ${c.accentYours}40 0%, ${c.accentYours}14 38%, ${c.accentYours}00 70%)` },
  text: { color: c.textPrimary, fontVariant: tabularNums },
  kicker: { color: c.accentYours, fontFamily: fonts.sansSemi, fontSize: 13, letterSpacing: 0.8 },
  hours: { fontFamily: fonts.display, fontSize: 60, lineHeight: 66 },
  hoursTall: { fontFamily: fonts.display, fontSize: 72, lineHeight: 78 },
  hoursLabel: { fontFamily: fonts.display, fontSize: 18, lineHeight: 23 },
  posters: { flexDirection: 'row', gap: GAP },
  poster: { borderRadius: 8, backgroundColor: c.bgElevated },
  number: { fontFamily: fonts.display, fontSize: 24, lineHeight: 29 },
  label: { color: c.textMuted, fontFamily: fonts.sansSemi, fontSize: 13, lineHeight: 17 },
  most: { color: c.textMuted, fontFamily: fonts.sans, fontSize: 14, lineHeight: 19 },
});
