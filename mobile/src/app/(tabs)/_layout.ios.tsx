import { NativeTabs } from 'expo-router/native-tabs';
import { View } from 'react-native';

import { OutboxNotice } from '@/components/OutboxNotice';
import { useTheme } from '@/theme';

// Tonight comes first when the tabs appear without a link, as after signing in.
export const unstable_settings = { anchor: '(home)' };

/**
 * iOS uses the system tab bar (UITabBarController), so it is placed the way
 * the platform expects: at the bottom on iPhone, as a sidebar or top bar on
 * iPad, and in the vertical control strip beside the content on iPhone
 * Duo's outer display and on its inner display in landscape. Search is the
 * system search tab, so it goes wherever the tabs go. Android keeps
 * the custom bar / rail in _layout.tsx. iPhone's bar holds five tabs (a
 * sixth folds into "More"), so Diary lives inside You, beside Collection.
 */
export default function TabsLayout() {
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1 }}>
      <NativeTabs tintColor={colors.textPrimary}>
        <NativeTabs.Trigger name="(home)">
          <NativeTabs.Trigger.Label>Tonight</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={{ default: 'moon', selected: 'moon.fill' }} />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="(tv)">
          <NativeTabs.Trigger.Label>TV</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={{ default: 'tv', selected: 'tv.fill' }} />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="(movies)">
          <NativeTabs.Trigger.Label>Movies</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={{ default: 'film', selected: 'film.fill' }} />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="(you)">
          <NativeTabs.Trigger.Label>You</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={{ default: 'person.crop.circle', selected: 'person.crop.circle.fill' }} />
        </NativeTabs.Trigger>
        {/* The system search tab: set apart at the end of the bar on iPhone, and
            with the other tabs in the iPhone Duo's control strip and iPad's sidebar.
            Picking it shows Discover; the keyboard waits for a tap on the field, or it
            would cover the page, and closing it would leave the tab. */}
        <NativeTabs.Trigger name="(search)" role="search" prominent disableAutomaticSearchActivation>
          <NativeTabs.Trigger.Label>Search</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
      <OutboxNotice />
    </View>
  );
}
