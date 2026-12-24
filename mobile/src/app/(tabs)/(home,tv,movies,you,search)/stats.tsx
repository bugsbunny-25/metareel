import { Stack, useLocalSearchParams } from 'expo-router';

import { StatsView } from '@/screens/StatsView';

export default function Stats() {
  const { kind } = useLocalSearchParams<{ kind?: string }>();
  return (
    <>
      <Stack.Screen options={{ headerTitle: 'Detailed stats' }} />
      <StatsView initial={kind === 'movie' || kind === 'tv' ? kind : undefined} />
    </>
  );
}
