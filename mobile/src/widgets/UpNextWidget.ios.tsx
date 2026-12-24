import { Button, HStack, Image, RoundedRectangle, Spacer, Text, VStack, ZStack } from '@expo/ui/swift-ui';
import { accessibilityLabel, buttonStyle, clipShape, containerBackground, font, foregroundStyle, frame, lineLimit, resizable, widgetURL } from '@expo/ui/swift-ui/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';

import { SIGNED_OUT_UP_NEXT, type UpNextProps } from './props';

// Up next: the next episode of the shows in progress, and what airs next.
// Home screen (small, medium) and lock screen (rectangular, inline) on iOS;
// a home screen widget on Android, 2x2 until you make it wider.
//
// Wide enough, each episode has a tick. The app is usually closed then, so a
// press only marks the row as waiting (dashed ring, and in words): the app
// queues it when it next runs (sync.ts). It is never drawn as saved; once it
// is, the row moves on to the next episode. A tick is named after its
// episode, so a press on a row that has just changed does nothing.
//
// The function runs on its own in the widget's process, which knows the UI
// components by their own names: use nothing else from this file, and never
// import one under another name (so each platform has its own file).

const UpNext = (p: UpNextProps, env: WidgetEnvironment) => {
  'widget';
  const muted = '#8e8e93';
  const bg = [containerBackground('#0b0b0c', 'widget'), widgetURL(p.url)];
  const first = p.items[0];
  if (env.widgetFamily === 'accessoryInline') {
    return <Text>{first ? `${first.title} ${first.line}` : p.airing || 'Nothing up next'}</Text>;
  }
  if (env.widgetFamily === 'accessoryRectangular') {
    return (
      <VStack alignment="leading" spacing={1} modifiers={[widgetURL(p.url)]}>
        <Text modifiers={[font({ size: 13, weight: 'semibold' }), lineLimit(1)]}>{first?.title ?? 'Up next'}</Text>
        <Text modifiers={[font({ size: 12 }), lineLimit(1)]}>{first?.line ?? (p.airing || 'Nothing in progress')}</Text>
      </VStack>
    );
  }
  if (p.state !== 'ok') {
    return (
      <VStack alignment="leading" spacing={4} modifiers={bg}>
        <Text modifiers={[font({ size: 11, weight: 'semibold' }), foregroundStyle(muted)]}>UP NEXT</Text>
        <Spacer />
        <Text modifiers={[font({ size: 14 }), foregroundStyle('#f5f5f7')]}>
          {p.state === 'signedOut' ? 'Sign in to metareel' : 'Tick an episode of a show to start'}
        </Text>
      </VStack>
    );
  }
  if (env.widgetFamily === 'systemMedium' && first) {
    return (
      <VStack alignment="leading" spacing={8} modifiers={bg}>
        <Text modifiers={[font({ size: 11, weight: 'semibold' }), foregroundStyle(muted)]}>UP NEXT</Text>
        {p.items.slice(0, 2).map((r) => {
          const id = `${r.show}-${r.season}-${r.episode}`;
          return (
            <HStack key={id} spacing={12}>
              <ZStack modifiers={[frame({ width: 34, height: 50 }), clipShape('roundedRectangle', 6)]}>
                <RoundedRectangle cornerRadius={6} modifiers={[foregroundStyle('#222225')]} />
                {r.poster ? <Image uiImage={r.poster} modifiers={[resizable()]} /> : null}
              </ZStack>
              <VStack alignment="leading" spacing={1}>
                <Text modifiers={[font({ size: 15, weight: 'bold', design: 'serif' }), foregroundStyle('#f5f5f7'), lineLimit(1)]}>{r.title}</Text>
                <Text modifiers={[font({ size: 12 }), foregroundStyle(muted), lineLimit(1)]}>{r.line}</Text>
                {r.tickedAt ? <Text modifiers={[font({ size: 11 }), foregroundStyle('#ff8a4c'), lineLimit(1)]}>Watched · waiting to sync</Text> : null}
              </VStack>
              <Spacer />
              {r.tickedAt ? (
                <ZStack modifiers={[frame({ width: 44, height: 44 })]}>
                  <Image systemName="circle.dashed" size={28} color="#ff8a4c" />
                  <Image systemName="checkmark" size={12} color="#ff8a4c" />
                </ZStack>
              ) : r.show ? (
                <Button
                  target={`tick-${id}`}
                  modifiers={[buttonStyle('plain'), accessibilityLabel(`Mark ${r.title} ${r.line} watched`)]}
                  onPress={() => ({ items: p.items.map((x) => (x === r ? { ...x, tickedAt: new Date().toISOString() } : x)) })}
                >
                  <Image systemName="checkmark.circle" size={26} color="#a1a1a8" modifiers={[frame({ width: 44, height: 44 })]} />
                </Button>
              ) : null}
            </HStack>
          );
        })}
        <Spacer />
      </VStack>
    );
  }
  const rows = p.items.slice(0, 1);
  return (
    <VStack alignment="leading" spacing={6} modifiers={bg}>
      <Text modifiers={[font({ size: 11, weight: 'semibold' }), foregroundStyle(muted)]}>UP NEXT</Text>
      {rows.map((r) => (
        <VStack key={r.title} alignment="leading" spacing={1}>
          <Text modifiers={[font({ size: 15, weight: 'bold', design: 'serif' }), foregroundStyle('#f5f5f7'), lineLimit(2)]}>
            {r.title}
          </Text>
          <Text modifiers={[font({ size: 12 }), foregroundStyle(muted), lineLimit(1)]}>{r.line}</Text>
        </VStack>
      ))}
      <Spacer />
      {p.airing ? <Text modifiers={[font({ size: 11 }), foregroundStyle('#ff8a4c'), lineLimit(1)]}>{`Next: ${p.airing}`}</Text> : null}
    </VStack>
  );
};

export default createWidget<UpNextProps>('UpNext', UpNext, SIGNED_OUT_UP_NEXT);
