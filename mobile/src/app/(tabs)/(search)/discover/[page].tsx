import { useLocalSearchParams } from 'expo-router';

import type { KindFilter } from '@/data/discover';
import { DiscoverPage } from '@/screens/DiscoverPage';
import type { DiscoverPageName } from '@/screens/discover-parts';

/** A Discover section in full: posters, days, a ranking or faces. */
export default function DiscoverRoute() {
  const { page, kind, day, every } = useLocalSearchParams<{ page: DiscoverPageName; kind?: KindFilter; day?: string; every?: string }>();
  return <DiscoverPage page={page} initialKind={kind === 'movie' || kind === 'tv' ? kind : 'all'} day={day} everyService={every === '1'} />;
}
