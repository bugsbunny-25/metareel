import { Stack } from 'expo-router';
import { ActivityIndicator, ScrollView } from 'react-native';

import { EmptyPage } from '@/components/EmptyPage';
import { Panel } from '@/components/Screen';
import { Text } from '@/components/Text';
import { useSavings } from '@/data/queries';
import { useTabBarSpace } from '@/layout/tab-bar-space';
import { useWhileFocused } from '@/lib/follow';
import { formatMoney } from '@/lib/format';
import { BreakEven, PlanBalance } from '@/screens/stats-parts';
import { useTheme } from '@/theme';

/**
 * Your cinema subscriptions and whether they pay off: this period's covered
 * films against the break-even count, and the all-time balance. Plans are
 * added and edited on the web.
 */
export default function Subscriptions() {
  const { colors, gutter } = useTheme();
  const barSpace = useTabBarSpace();
  const savings = useSavings();
  // A film logged meanwhile counts when you're back to see it.
  const subs = useWhileFocused(savings.data)?.subscriptions ?? [];
  return (
    <ScrollView style={{ backgroundColor: colors.bgCanvas }} contentContainerStyle={{ padding: gutter.compact, paddingBottom: gutter.compact + barSpace, gap: 16 }}>
      <Stack.Screen options={{ headerTitle: 'Subscriptions' }} />
      {savings.isPending ? <ActivityIndicator color={colors.textMuted} /> : null}
      {savings.data && !subs.length ? (
        <EmptyPage heading="No cinema subscriptions" text="Add yours on the web, under Settings → Cinema subscriptions, to see here whether it pays for itself." />
      ) : null}
      {subs.map((s) => {
        const month = s.months?.[s.months.length - 1];
        const need = s.break_even_watches ?? null;
        const done = month?.watches ?? 0;
        const saved = s.saved_minor ?? 0;
        return (
          <Panel key={s.id} title={s.plan}>
            <Text variant="muted">
              {formatMoney(s.price_minor, s.currency)} a {s.period}
              {s.active ? '' : ' · ended'}
            </Text>
            {s.active && need ? <BreakEven done={done} need={need} what="films this month to break even" /> : null}
            <PlanBalance saved={saved} currency={s.currency} films={s.watches ?? 0} lost="Cost" />
            {s.estimated ? <Text variant="caption">{s.estimated} valued at your usual ticket price</Text> : null}
          </Panel>
        );
      })}
    </ScrollView>
  );
}
