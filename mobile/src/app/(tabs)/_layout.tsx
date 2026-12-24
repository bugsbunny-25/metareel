import { TabList, Tabs, TabSlot, TabTrigger } from 'expo-router/ui';

import type { IconName } from '@/components/Icon';
import { OutboxNotice } from '@/components/OutboxNotice';
import { NavBar, NavItem, NavSearch } from '@/layout/TabBar';
import { useWindowClass } from '@/layout/window-class';
import { useTheme } from '@/theme';

const TABS: { name: string; href: '/' | '/tv' | '/movies' | '/you'; label: string; icon: IconName }[] = [
  { name: '(home)', href: '/', label: 'Tonight', icon: 'tonight' },
  { name: '(tv)', href: '/tv', label: 'TV', icon: 'tv' },
  { name: '(movies)', href: '/movies', label: 'Movies', icon: 'film' },
  { name: '(you)', href: '/you', label: 'You', icon: 'user' },
];

// Tonight comes first when the tabs appear without a link, as after signing in.
export const unstable_settings = { anchor: '(home)' };

/**
 * One navigator for every window size: a bar floating over the content on
 * compact windows and a navigation rail beside it on medium and expanded
 * ones. Only styles change when a foldable unfolds or a window resizes, so
 * the screens (and whatever was half-typed in them) are never remounted.
 */
export default function TabsLayout() {
  const rail = useWindowClass() !== 'compact';
  const { colors } = useTheme();
  return (
    <Tabs style={{ flex: 1, flexDirection: rail ? 'row' : 'column', backgroundColor: colors.bgCanvas }}>
      <TabList asChild>
        <NavBar rail={rail}>
          {TABS.map((t) => (
            <TabTrigger key={t.name} name={t.name} href={t.href} asChild>
              <NavItem rail={rail} tabName={t.name} label={t.label} icon={t.icon} />
            </TabTrigger>
          ))}
          <TabTrigger name="(search)" href="/find" asChild>
            <NavSearch rail={rail} />
          </TabTrigger>
        </NavBar>
      </TabList>
      <TabSlot style={{ flex: 1 }} />
      <OutboxNotice />
    </Tabs>
  );
}
