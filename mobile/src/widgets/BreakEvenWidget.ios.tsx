import { ProgressView, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { containerBackground, font, foregroundStyle, lineLimit, tint, widgetURL } from '@expo/ui/swift-ui/modifiers';
import { createWidget } from 'expo-widgets';

import { type BreakEvenProps, SIGNED_OUT_BREAK_EVEN } from './props';

// Break-even: the cinema plan's month against the films it takes to pay off.
// One file per platform, components under their own names: UpNextWidget.ios.tsx
// says why.

const BreakEven = (p: BreakEvenProps) => {
  'widget';
  const muted = '#8e8e93';
  return (
    <VStack alignment="leading" spacing={6} modifiers={[containerBackground('#0b0b0c', 'widget'), widgetURL(p.url)]}>
      <Text modifiers={[font({ size: 11, weight: 'semibold' }), foregroundStyle(muted), lineLimit(1)]}>
        {p.state === 'ok' ? p.plan.toUpperCase() : 'CINEMA PLAN'}
      </Text>
      {p.state === 'ok' ? (
        <>
          <Text modifiers={[font({ size: 15, weight: 'bold', design: 'serif' }), foregroundStyle('#f5f5f7'), lineLimit(2)]}>{p.progressLabel}</Text>
          <ProgressView value={p.progress} modifiers={[tint('#ff8a4c')]} />
          <Spacer />
          <Text modifiers={[font({ size: 11 }), foregroundStyle(muted), lineLimit(2)]}>{p.balance}</Text>
        </>
      ) : (
        <Text modifiers={[font({ size: 14 }), foregroundStyle('#f5f5f7')]}>
          {p.state === 'signedOut' ? 'Sign in to metareel' : 'Add a cinema subscription to track its break-even'}
        </Text>
      )}
    </VStack>
  );
};

export default createWidget<BreakEvenProps>('BreakEven', BreakEven, SIGNED_OUT_BREAK_EVEN);
