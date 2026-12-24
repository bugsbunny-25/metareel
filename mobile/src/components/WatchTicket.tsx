import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated';

import type { components } from '@/api/schema';
import { fadeIn } from '@/lib/motion';
import { ticketPaper, useTheme } from '@/theme';

import { FormatLogo } from './FormatLogo';
import { Icon } from './Icon';
import { Poster } from './Poster';
import { Roll } from './Roll';
import { Text } from './Text';

type Format = NonNullable<components['schemas']['WatchEntry']['formats']>[number];
export type Fact = { key: string; value: string; formats?: Format[] };

/** Longer than this and a fact gets a line of its own. */
const SHORT = 14;
const isWide = (f: Fact) => f.value.length > SHORT || !!f.formats?.some((x) => x.logo_url);

/**
 * One watch as a ticket: poster and name, then the facts that were recorded in
 * columns, then the place and your notes under the cut. A cinema watch is
 * cream paper; anything else is the same layout in the normal panel. Edited
 * values roll when the log sheet closes; opening it moves nothing.
 */
export function WatchTicket({
  paper,
  kicker,
  title,
  under,
  poster,
  sharedTag,
  stars,
  liked,
  facts,
  place,
  notes,
  onOpen,
}: {
  paper: boolean;
  /** Where in a word: "Cinema", "Streaming". */
  kicker: string;
  title: string;
  /** The year, or which episode. */
  under: string;
  poster?: string | null;
  sharedTag?: string;
  stars: string;
  liked: boolean;
  facts: Fact[];
  place: string;
  notes: string;
  onOpen: () => void;
}) {
  const { colors, radius } = useTheme();
  const look = paper
    ? ticketPaper
    : { paper: colors.bgSurface, ink: colors.textPrimary, muted: colors.textMuted, cut: colors.borderStrong, yours: colors.accentYours };
  const large = useWindowDimensions().fontScale > 1.3;
  const caps = [styles.caps, { color: look.muted }];
  return (
    <LayoutAnimationConfig skipEntering>
      <View style={[styles.ticket, { backgroundColor: look.paper, borderRadius: radius.panel }]}>
        <View style={styles.head}>
          <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={`Open ${title}`} style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}>
            <Poster path={poster} title={title} width={92} sharedTag={sharedTag} />
          </Pressable>
          <View style={styles.name}>
            <Text variant="caption" style={caps}>
              {kicker}
            </Text>
            <Text variant="title" selectable onPress={onOpen} style={{ color: look.ink }}>
              {title}
            </Text>
            {under ? (
              <Text num selectable style={{ color: look.muted }}>
                {under}
              </Text>
            ) : null}
            {stars || liked ? (
              <View style={styles.rating}>
                {stars ? <Roll text={stars} style={{ color: look.yours, fontSize: 20, lineHeight: 26 }} accessibilityLabel={`Rated ${stars}`} /> : null}
                {liked ? (
                  <View accessible accessibilityLabel="Liked">
                    <Icon name="heart-fill" size={20} color={look.yours} />
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
        </View>
        <View style={styles.facts}>
          {/* Short ones first, so they fill the columns. */}
          {[...facts.filter((f) => !isWide(f)), ...facts.filter(isWide)].map((f) => (
              <Animated.View key={f.key} entering={fadeIn} style={{ width: isWide(f) ? '100%' : large ? '50%' : '33.33%', paddingRight: 10 }}>
                <Text variant="caption" style={caps}>
                  {f.key}
                </Text>
                {f.formats ? <Formats formats={f.formats} ink={look.ink} plate={paper} /> : <Roll text={f.value} variant="label" num selectable style={[styles.value, { color: look.ink }]} />}
              </Animated.View>
          ))}
        </View>
        {place || notes ? (
          <>
            <View style={styles.cut}>
              <View style={[styles.dashes, { borderColor: look.cut }]} />
              <View style={[styles.notch, { left: -10, backgroundColor: colors.bgCanvas }]} />
              <View style={[styles.notch, { right: -10, backgroundColor: colors.bgCanvas }]} />
            </View>
            <View style={styles.foot}>
              {place ? <Roll text={place} variant="caption" selectable style={{ color: look.muted, fontSize: 14, lineHeight: 19 }} /> : null}
              {notes ? (
                <Text selectable style={{ color: look.ink, fontSize: 16, lineHeight: 23 }}>
                  {notes}
                </Text>
              ) : null}
            </View>
          </>
        ) : null}
      </View>
    </LayoutAnimationConfig>
  );
}

/** Formats by their logo on its dark plate, with the name beside it: some logos (a Criterion "C") don't say it. */
function Formats({ formats, ink, plate }: { formats: Format[]; ink: string; /** The plate shows (on paper): the logo sits in its middle. */ plate: boolean }) {
  return (
    <View style={styles.formats}>
      {formats.map((f) => (
        <View key={f.slug} style={styles.format}>
          {f.logo_url ? <FormatLogo url={f.logo_url} mono={f.logo_display === 'mono'} height={14} maxWidth={52} align={plate ? 'center' : 'left'} /> : null}
          <Text variant="label" selectable style={[styles.value, { color: ink }]}>
            {f.label}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  ticket: { overflow: 'hidden', borderCurve: 'continuous' },
  head: { flexDirection: 'row', gap: 14, padding: 16 },
  name: { flex: 1, gap: 2 },
  caps: { textTransform: 'uppercase', letterSpacing: 0.4, fontSize: 12 },
  rating: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 12, paddingLeft: 16, paddingRight: 6, paddingBottom: 16 },
  value: { fontSize: 15, lineHeight: 21 },
  cut: { height: 20, justifyContent: 'center' },
  dashes: { borderTopWidth: 2, borderStyle: 'dashed', marginHorizontal: 14 },
  notch: { position: 'absolute', width: 20, height: 20, borderRadius: 10 },
  foot: { gap: 4, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 18 },
  formats: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 1 },
  format: { flexDirection: 'row', alignItems: 'center', gap: 7 },
});
