import { router, useLocalSearchParams } from 'expo-router';

import { searchAction } from '@/layout/root-header';
import { TabbedRoot } from '@/layout/TabbedRoot';
import { usePersisted } from '@/lib/persisted';
import { DiaryView } from '@/screens/DiaryView';
import { CollectionView } from '@/screens/CollectionView';
import { YouView } from '@/screens/YouView';

type Page = 'you' | 'diary' | 'collection';
const PAGES: Page[] = ['you', 'diary', 'collection'];
// Before Collection took the web app's name it was "Library": a saved page or
// a ?page=library link still opens it.
const LEGACY = { library: 'collection' } as const;
const page = (v: string | null | undefined): Page | null =>
  PAGES.includes(v as Page) ? (v as Page) : v && v in LEGACY ? LEGACY[v as keyof typeof LEGACY] : null;

/**
 * The You tab: You (profile and statistics), Diary (every watch) and
 * Collection (your discs on their shelves; the web's Collection, not its
 * Library of tracked titles), switched by tabs under the title. The page
 * last open comes back; /you?page=diary opens one directly.
 */
export default function YouTab() {
  const params = useLocalSearchParams<{ page?: string }>();
  const [stored, setSaved] = usePersisted<Page | keyof typeof LEGACY>('tabs.you.page', 'you', [...PAGES, ...(Object.keys(LEGACY) as (keyof typeof LEGACY)[])]);
  const current = page(params.page) ?? page(stored) ?? 'you';
  const open = (p: Page) => {
    setSaved(p);
    if (params.page) router.setParams({ page: undefined });
  };
  return (
    <TabbedRoot
      title="You"
      actions={[{ label: 'Settings', sf: 'gearshape', icon: 'settings', onPress: () => router.push('/settings') }, searchAction]}
      segments={[
        { key: 'you', label: 'You' },
        { key: 'diary', label: 'Diary' },
        { key: 'collection', label: 'Collection' },
      ]}
      segment={current}
      onSegment={open}
    >
      {current === 'you' ? <YouView onOpen={open} /> : current === 'diary' ? <DiaryView /> : <CollectionView />}
    </TabbedRoot>
  );
}
