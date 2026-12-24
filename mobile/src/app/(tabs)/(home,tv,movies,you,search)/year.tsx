import { Stack } from 'expo-router';

import { YearView } from '@/screens/YearView';

/** Your year as a picture to share (You → This year). */
export default function Year() {
  return <YearView onTitle={(year) => <Stack.Screen options={{ headerTitle: String(year) }} />} />;
}
