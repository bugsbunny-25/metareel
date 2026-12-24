import * as Sharing from 'expo-sharing';
import { type ComponentRef, type RefObject, useRef, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, useWindowDimensions, View } from 'react-native';
import { captureRef } from 'react-native-view-shot';

import { useSignedIn } from '@/auth/session';
import { Button } from '@/components/Button';
import { EmptyPage } from '@/components/EmptyPage';
import { LoadError } from '@/components/LoadError';
import { Text } from '@/components/Text';
import { Toggle } from '@/components/Toggle';
import { PICTURE, type Shape, YearPicture } from '@/components/YearPicture';
import { useAccount, useStatsYear } from '@/data/queries';
import { useLibrary } from '@/data/scope';
import { yearPicture } from '@/data/year-picture';
import { useTabBarSpace } from '@/layout/tab-bar-space';
import { findTitle } from '@/lib/actions';
import { useToday } from '@/lib/today';
import { MiniSegment } from '@/screens/stats-parts';
import { useTheme } from '@/theme';

async function sharePicture(picture: RefObject<ComponentRef<typeof View> | null>, size: { width: number; height: number }, year: number) {
  try {
    const uri = await captureRef(picture, { format: 'png', result: 'tmpfile', fileName: `metareel-${year}`, width: size.width * 3, height: size.height * 3, sizeUnit: 'px' });
    await Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: `Your ${year}` });
  } catch {
    Alert.alert("Couldn't share the picture", 'Try again in a moment.');
  }
}

/**
 * Your year as a picture to share, tall or square. It is drawn and saved on
 * this phone, and only the share sheet gets it. Your name is on it only if
 * you turn that on, each time.
 */
export function YearView({ onTitle }: { onTitle: (year: number) => React.ReactNode }) {
  const { colors, gutter, radius } = useTheme();
  const barSpace = useTabBarSpace();
  const window = useWindowDimensions();
  const session = useSignedIn();
  const account = useAccount();
  const library = useLibrary();
  const now = Number(useToday().slice(0, 4));
  const current = useStatsYear(now);
  // In January, before anything is logged, last year is the one to share.
  const bare = !!current.data && !current.data.totals?.watches;
  const before = useStatsYear(now - 1, bare);
  const last = bare && !!before.data?.totals?.watches;
  const year = last ? now - 1 : now;
  const [shape, setShape] = useState<Shape>('tall');
  const [named, setNamed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState<ReadonlySet<string>>(new Set());
  const picture = useRef<ComponentRef<typeof View>>(null);

  const facts = yearPicture(last ? before.data : current.data, (t) => library.data?.get(`${t.tmdb_kind}:${t.tmdb_id}`)?.poster_path);
  const name = account.data?.user?.username ?? session.user.username;
  const waits = (q: { data?: unknown; isError: boolean; fetchStatus: string }) => !q.data && (q.isError || q.fetchStatus === 'paused');
  const failed = waits(current) || (bare && waits(before));
  // The posters are part of the picture: it isn't shared half drawn.
  const ready = !library.isLoading && !!facts?.posters.every((p) => loaded.has(p));

  const size = PICTURE[shape];
  const scale = Math.min((window.width - gutter.compact * 2) / size.width, (window.height * 0.56) / size.height, 1.2);

  async function share() {
    setBusy(true);
    await sharePicture(picture, size, year);
    setBusy(false);
  }

  return (
    <ScrollView
      style={{ backgroundColor: colors.bgCanvas }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: gutter.compact, paddingBottom: 32 + barSpace, gap: 16, width: '100%', maxWidth: 520, alignSelf: 'center' }}
    >
      {onTitle(year)}
      {failed ? (
        <LoadError message="Couldn't load your year. It needs a connection." busy={current.isFetching} onRetry={() => (waits(current) ? current.refetch() : before.refetch())} />
      ) : !current.data || (bare && !before.data) ? (
        <ActivityIndicator color={colors.textMuted} style={{ marginTop: 40 }} />
      ) : !facts ? (
        <EmptyPage heading={`Nothing logged in ${now}`} text="Your year fills in as you log films and episodes, and then you can share it." art="any" action={{ title: 'Find something you watched', onPress: findTitle }} />
      ) : (
        <>
          <MiniSegment
            options={[
              ['tall', 'Tall'],
              ['square', 'Square'],
            ]}
            value={shape}
            onChange={setShape}
          />
          <View
            accessible
            accessibilityRole="image"
            accessibilityLabel={[
              `${named ? `${name}’s ` : ''}${year} in metareel`,
              `${facts.hours} ${facts.hoursLabel}`,
              ...facts.numbers.map((n) => `${n.value} ${n.label}`),
              facts.most ? `Most watched: ${facts.most}` : '',
            ]
              .filter(Boolean)
              .join('. ')}
            style={{ alignSelf: 'center', width: size.width * scale, height: size.height * scale, borderRadius: radius.hero, borderCurve: 'continuous', overflow: 'hidden' }}
          >
            <View style={{ ...size, transformOrigin: 'top left', transform: [{ scale }] }}>
              <YearPicture ref={picture} facts={facts} year={year} name={named ? name : undefined} shape={shape} onPoster={(p) => setLoaded((s) => (s.has(p) ? s : new Set(s).add(p)))} />
            </View>
          </View>
          <Button title="Share picture" busy={busy || !ready} onPress={() => void share()} />
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 }}>
            <Text style={{ flexShrink: 1 }}>Include my name</Text>
            <Toggle value={named} onValueChange={setNamed} label="Include my name" />
          </View>
          <Text variant="caption">Made on this phone. Nothing is uploaded, and prices and places are never on it.</Text>
        </>
      )}
    </ScrollView>
  );
}
