import { router } from 'expo-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Text } from '@/components/Text';
import { setFilmChoice, useFilmChoice } from '@/data/film-choice';
import { useFilmRows } from '@/data/film-rows';
import { activeKeys, filterRows, genresOf, IMDB, LENGTHS, NO_FILTERS, PLACES, SORTS } from '@/data/watchlist-filter';
import { SheetPage } from '@/layout/SheetPage';
import { useToday } from '@/lib/today';
import { useTheme } from '@/theme';

/** Genres shown before More. */
const FEW_GENRES = 6;

/** Movies' filters and order. The button counts as you pick; the list behind changes when the sheet closes. */
export default function FilmFilter() {
  const { colors } = useTheme();
  const saved = useFilmChoice();
  const [draft, setDraft] = useState(saved);
  const [more, setMore] = useState(false);
  const { filters, sort } = draft;
  const data = useFilmRows(filters.where, useToday());
  const left = filterRows(data.rows, filters).rows.length;
  const all = genresOf(data.rows);
  // One picked earlier stays in reach, though no film left has it.
  const genres = [...new Set([...(more ? all : all.slice(0, FEW_GENRES)), ...filters.genres])];
  const set = (patch: Partial<typeof filters>) => setDraft({ ...draft, filters: { ...filters, ...patch } });

  // However it closes: the button, the cross, or a swipe down.
  const latest = useRef(draft);
  useEffect(() => {
    latest.current = draft;
  }, [draft]);
  useEffect(() => () => setFilmChoice(latest.current), []);

  return (
    <SheetPage
      title="Filter and sort"
      right={
        activeKeys(filters).length ? (
          <Pressable onPress={() => set(NO_FILTERS)} accessibilityRole="button" accessibilityLabel="Clear the filters" style={styles.clear}>
            <Text variant="label" style={{ color: colors.accentYours }}>
              Clear
            </Text>
          </Pressable>
        ) : null
      }
      footer={<Button title={data.pending ? 'Counting…' : data.stuck ? 'Done' : left ? `Show ${left} ${left === 1 ? 'film' : 'films'}` : 'No films left'} onPress={() => router.back()} />}
    >
      <Choices label="Length" options={LENGTHS} value={filters.length} onPick={(length) => set({ length })} />
      {genres.length ? (
        <Group label="Genre">
          {genres.map((g) => (
            <Chip key={g} role="checkbox" label={g} selected={filters.genres.includes(g)} onPress={() => set({ genres: filters.genres.includes(g) ? filters.genres.filter((x) => x !== g) : [...filters.genres, g] })} />
          ))}
          {all.length > genres.length ? <Chip label="More" onPress={() => setMore(true)} /> : null}
        </Group>
      ) : null}
      <Choices label="Where" options={PLACES} value={filters.where} onPick={(where) => set({ where })} />
      {data.stuck ? <Text variant="muted">Where they play needs a connection.</Text> : null}
      <Choices label="IMDb rating" options={IMDB} value={filters.imdb} onPick={(imdb) => set({ imdb })} />
      <Choices label="Sort by" options={SORTS} value={sort} onPick={(v) => setDraft({ ...draft, sort: v })} />
    </SheetPage>
  );
}

function Group({ label, radio, children }: { label: string; radio?: boolean; children: ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      <Text variant="label" style={{ fontSize: 14 }}>
        {label}
      </Text>
      <View style={styles.chips} accessibilityRole={radio ? 'radiogroup' : undefined} accessibilityLabel={label}>
        {children}
      </View>
    </View>
  );
}

function Choices<T extends string>({ label, options, value, onPick }: { label: string; options: [T, string][]; value: T; onPick: (v: T) => void }) {
  return (
    <Group label={label} radio>
      {options.map(([v, text]) => (
        <Chip key={v} role="radio" label={text} selected={v === value} onPress={() => onPick(v)} />
      ))}
    </Group>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  clear: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
});
