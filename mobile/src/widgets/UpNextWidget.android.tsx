import { Box, Column, Image, Row, Spacer, Text } from '@expo/ui/jetpack-compose';
import { background, clickable, fillMaxSize, fillMaxWidth, padding, paddingAll, size, width } from '@expo/ui/jetpack-compose/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';

import { SIGNED_OUT_UP_NEXT, type UpNextProps } from './props';

// The Android half: UpNextWidget.ios.tsx says how the tick works and what the
// function may use.
const UpNext = (p: UpNextProps, env: WidgetEnvironment) => {
  'widget';
  const first = p.items[0];
  // A press runs this again without a size, and has to find its tick.
  const dp = env.widgetSize;
  if (p.state === 'ok' && first && (!dp || dp.width >= 220)) {
    const fit = dp ? Math.max(1, Math.floor((dp.height - 46) / 60)) : p.items.length;
    // Glance knows neither weight nor spacing between children: what the padding, poster, gap and tick leave.
    const words = (dp?.width ?? 300) - 28 - 34 - 12 - 48;
    return (
      <Column modifiers={[fillMaxSize(), background('#0b0b0c'), paddingAll(14)]}>
        <Text color="#8e8e93" style={{ fontSize: 11, fontWeight: '600' }}>UP NEXT</Text>
        {p.items.slice(0, fit).map((r) => {
          const id = `${r.show}-${r.season}-${r.episode}`;
          return (
            <Row key={id} modifiers={[fillMaxWidth(), padding(0, 8, 0, 0)]} verticalAlignment="center">
              <Box modifiers={[size(34, 50), background('#222225')]}>
                {r.poster ? <Image source={{ uri: r.poster }} contentScale="crop" modifiers={[size(34, 50)]} /> : null}
              </Box>
              <Spacer modifiers={[width(12)]} />
              <Column modifiers={[width(words)]}>
                <Text color="#f5f5f7" maxLines={1} overflow="ellipsis" style={{ fontSize: 15, fontWeight: '700', fontFamily: 'serif' }}>
                  {r.title}
                </Text>
                <Text color="#8e8e93" maxLines={1} overflow="ellipsis" style={{ fontSize: 12 }}>{r.line}</Text>
                {r.tickedAt ? (
                  <Text color="#ff8a4c" maxLines={1} overflow="ellipsis" style={{ fontSize: 11 }}>Watched · waiting to sync</Text>
                ) : null}
              </Column>
              {r.tickedAt ? (
                <Box contentAlignment="center" modifiers={[size(48, 48)]}>
                  <Image source={{ uri: 'widget_tick_waiting' }} contentDescription="Waiting to sync" modifiers={[size(28, 28)]} />
                </Box>
              ) : r.show ? (
                <Box
                  contentAlignment="center"
                  modifiers={[
                    size(48, 48),
                    {
                      ...clickable((() => ({ items: p.items.map((x) => (x === r ? { ...x, tickedAt: new Date().toISOString() } : x)) })) as () => void),
                      target: `tick-${id}`,
                    } as ReturnType<typeof clickable>,
                  ]}
                >
                  <Image source={{ uri: 'widget_tick' }} contentDescription={`Mark ${r.title} ${r.line} watched`} modifiers={[size(28, 28)]} />
                </Box>
              ) : null}
            </Row>
          );
        })}
      </Column>
    );
  }
  return (
    <Column modifiers={[fillMaxSize(), background('#0b0b0c'), paddingAll(14)]} verticalArrangement={{ spacedBy: 4 }}>
      <Text color="#8e8e93" style={{ fontSize: 11, fontWeight: '600' }}>UP NEXT</Text>
      {p.state !== 'ok' || !first ? (
        <Text color="#f5f5f7" style={{ fontSize: 14 }}>
          {p.state === 'signedOut' ? 'Sign in to metareel' : p.airing ? `Next: ${p.airing}` : 'Tick an episode of a show to start'}
        </Text>
      ) : (
        <Column verticalArrangement={{ spacedBy: 2 }}>
          <Text color="#f5f5f7" maxLines={2} overflow="ellipsis" style={{ fontSize: 16, fontWeight: '700', fontFamily: 'serif' }}>
            {first.title}
          </Text>
          <Text color="#8e8e93" maxLines={1} overflow="ellipsis" style={{ fontSize: 12 }}>{first.line}</Text>
          {p.airing ? (
            <Text color="#ff8a4c" maxLines={1} overflow="ellipsis" style={{ fontSize: 11 }}>{`Next: ${p.airing}`}</Text>
          ) : null}
        </Column>
      )}
    </Column>
  );
};

export default createWidget<UpNextProps>('UpNext', UpNext, SIGNED_OUT_UP_NEXT);
