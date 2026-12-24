import { Stack } from 'expo-router';
import { type ComponentRef, type Ref, useEffect, useRef, useState } from 'react';
import { type FlatList, StyleSheet, TextInput, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { nativeRootHeader, RootTitle, useRootScroll, useRootSideInsets } from '@/layout/root-header';
import { useTabBarSpace } from '@/layout/tab-bar-space';
import { useTabScrollToTop } from '@/layout/tab-scroll';
import { openTitle } from '@/lib/actions';
import { type SearchResult, SearchResults } from '@/screens/SearchResults';
import { useTheme } from '@/theme';

const PLACEHOLDER = 'Title, person, or a link';

/**
 * The search tab: Discover until you type, results after. On iOS the field
 * is the system's (in the tab bar on iPhone, beside the tabs in the iPhone
 * Duo's control strip and on iPad); on Android it is the first thing on the
 * page, and tapping the tab again goes to it. A pick opens in this tab.
 */
export default function Find() {
  const { colors } = useTheme();
  const side = useRootSideInsets();
  const scroll = useRootScroll();
  const barSpace = useTabBarSpace();
  const list = useRef<FlatList<SearchResult>>(null);
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text), text ? 300 : 0);
    return () => clearTimeout(t);
  }, [text]);
  useTabScrollToTop('(search)', () => {
    list.current?.scrollToOffset({ offset: 0, animated: true });
    field.current?.focus();
  });
  const typing = !!text.trim();
  return (
    // No view around them on iOS: the large title only follows a list that is the screen's first view.
    <>
      {nativeRootHeader ? (
        <>
          <Stack.Screen options={{ title: typing ? 'Search' : 'Discover' }} />
          <Stack.SearchBar
            placement="automatic"
            placeholder={PLACEHOLDER}
            autoCapitalize="none"
            tintColor={colors.accentYours}
            textColor={colors.textPrimary}
            onChangeText={(e) => setText(e.nativeEvent.text)}
            onCancelButtonPress={() => setText('')}
          />
        </>
      ) : (
        // Above the list, not in it: results come and go under the field without it losing focus.
        <View style={{ paddingTop: scroll.paddingTop, paddingLeft: 16 + side.left, paddingRight: 16 + side.right, paddingBottom: 8, gap: 12 }}>
          <RootTitle>{typing ? 'Search' : 'Discover'}</RootTitle>
          <SearchField ref={field} value={text} onChange={setText} />
        </View>
      )}
      <SearchResults
        q={q}
        discover
        listRef={list}
        onPick={(kind, id, title, poster, tag) => openTitle({ kind, id, title, poster, tag })}
        onClear={nativeRootHeader ? undefined : () => setText('')}
        contentInsetAdjustmentBehavior={scroll.contentInsetAdjustmentBehavior}
        paddingBottom={32 + barSpace}
        insetLeft={side.left}
        insetRight={side.right}
      />
    </>
  );
}

function SearchField({ ref, value, onChange }: { ref: Ref<ComponentRef<typeof TextInput>>; value: string; onChange: (t: string) => void }) {
  const { colors, fonts } = useTheme();
  return (
    <View style={[styles.field, { backgroundColor: colors.bgElevated }]}>
      <Icon name="search" size={20} color={colors.textMuted} />
      <TextInput
        ref={ref}
        value={value}
        onChangeText={onChange}
        placeholder={PLACEHOLDER}
        placeholderTextColor={colors.textMuted}
        returnKeyType="search"
        autoCorrect={false}
        autoCapitalize="none"
        accessibilityLabel="Search titles and people"
        style={[styles.input, { color: colors.textPrimary, fontFamily: fonts.sans }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  field: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, borderRadius: 24, paddingHorizontal: 16 },
  input: { flex: 1, minHeight: 48, fontSize: 16, padding: 0 },
});
