import { Redirect, router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { openLog, openTitle } from '@/lib/actions';
import { SearchResults } from '@/screens/SearchResults';
import { useTheme } from '@/theme';

/** Looks up one title, over the tabs (Discover is the search tab); ?mode=log opens the log sheet (or the show) on pick, ?list= puts what you pick in that list and stays. */
export default function Search() {
  const { mode, q: initial, list, listName } = useLocalSearchParams<{ mode?: string; q?: string; list?: string; listName?: string }>();
  const { colors, fonts, gutter } = useTheme();
  const [text, setText] = useState(initial ?? '');
  const [q, setQ] = useState(initial ?? '');
  useEffect(() => {
    const t = setTimeout(() => setQ(text), 300);
    return () => clearTimeout(t);
  }, [text]);

  const pick = (kind: 'movie' | 'tv', id: string, title?: string, poster?: string) => {
    router.back();
    if (mode === 'log' && kind === 'movie') openLog({ kind, id, title, poster });
    else openTitle({ kind, id, title, poster });
  };

  if (!mode && !list && initial === undefined) return <Redirect href="/find" />;
  return (
    <View style={{ flex: 1, backgroundColor: colors.bgCanvas }}>
      <Stack.Screen options={{ headerTitle: list ? `Add to ${listName}` : mode === 'log' ? 'Log a film' : 'Search' }} />
      <View style={{ padding: gutter.compact, paddingBottom: 8 }}>
        <TextInput
          autoFocus
          value={text}
          onChangeText={setText}
          placeholder="Title, or an IMDb / TMDB / Netflix / Letterboxd link"
          placeholderTextColor={colors.textMuted}
          returnKeyType="search"
          autoCorrect={false}
          style={[styles.input, { backgroundColor: colors.bgElevated, color: colors.textPrimary, fontFamily: fonts.sans }]}
          accessibilityLabel="Search titles"
        />
      </View>
      <SearchResults
        q={q}
        onPick={pick}
        list={list ? { id: Number(list), name: listName ?? '' } : undefined}
        onClear={() => {
          setText('');
          setQ('');
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  input: { minHeight: 48, borderRadius: 24, paddingHorizontal: 18, fontSize: 16 },
});
