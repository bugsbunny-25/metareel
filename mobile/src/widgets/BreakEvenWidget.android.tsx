import { Column, LinearProgressIndicator, Text } from '@expo/ui/jetpack-compose';
import { background, fillMaxSize, fillMaxWidth, padding, paddingAll } from '@expo/ui/jetpack-compose/modifiers';
import { createWidget } from 'expo-widgets';

import { type BreakEvenProps, SIGNED_OUT_BREAK_EVEN } from './props';

// The Android half of BreakEvenWidget.ios.tsx. Glance knows no spacing between
// children, so each has its own padding.
const BreakEven = (p: BreakEvenProps) => {
  'widget';
  return (
    <Column modifiers={[fillMaxSize(), background('#0b0b0c'), paddingAll(14)]}>
      <Text color="#8e8e93" maxLines={1} style={{ fontSize: 11, fontWeight: '600' }}>
        {p.state === 'ok' ? p.plan.toUpperCase() : 'CINEMA PLAN'}
      </Text>
      {p.state === 'ok' ? (
        <Column>
          <Text color="#f5f5f7" maxLines={2} modifiers={[padding(0, 6, 0, 8)]} style={{ fontSize: 15, fontWeight: '700', fontFamily: 'serif' }}>
            {p.progressLabel}
          </Text>
          <LinearProgressIndicator progress={p.progress} color="#ff8a4c" trackColor="#2c2c2e" modifiers={[fillMaxWidth()]} />
          <Text color="#8e8e93" maxLines={2} modifiers={[padding(0, 8, 0, 0)]} style={{ fontSize: 11 }}>{p.balance}</Text>
        </Column>
      ) : (
        <Text color="#f5f5f7" modifiers={[padding(0, 6, 0, 0)]} style={{ fontSize: 14 }}>
          {p.state === 'signedOut' ? 'Sign in to metareel' : 'Add a cinema subscription to track its break-even'}
        </Text>
      )}
    </Column>
  );
};

export default createWidget<BreakEvenProps>('BreakEven', BreakEven, SIGNED_OUT_BREAK_EVEN);
