import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { breakEvenProps, newTicks, upNextProps } from '@/widgets/props';

const SHOWN = { details: true, names: false };

describe('upNextProps', () => {
  it('keeps episode names out until it knows they may show', () => {
    const glance = { up_next: [{ tmdb_id: '1', show_title: 'A', season_number: 1, episode_number: 1, name: 'Secret' }] };
    expect(upNextProps(glance).items[0].line).toBe('S01 E01');
    expect(upNextProps(glance, SHOWN).items[0].line).toBe('S01 E01 · Secret');
  });

  it('lists up to three shows, links the first, and names what airs next', () => {
    const p = upNextProps({
      up_next: [
        { tmdb_id: '1416', show_title: "Grey's Anatomy", season_number: 1, episode_number: 1, name: "A Hard Day's Night" },
        { tmdb_id: '2', show_title: 'B', season_number: 2, episode_number: 3, name: '' },
        { tmdb_id: '3', show_title: 'C', season_number: 1, episode_number: 9 },
        { tmdb_id: '4', show_title: 'D', season_number: 1, episode_number: 1 },
      ],
      next_airing: { tmdb_id: '1416', show_title: "Grey's Anatomy", season_number: 23, episode_number: 6, air_date: '2026-11-19' },
    }, SHOWN);
    expect(p.state).toBe('ok');
    expect(p.items).toHaveLength(3);
    expect(p.items[0]).toEqual({ title: "Grey's Anatomy", line: "S01 E01 · A Hard Day's Night", show: '1416', season: 1, episode: 1 });
    expect(p.items[1].line).toBe('S02 E03');
    expect(p.url).toBe('metareel:///show/1416');
    expect(p.airing).toMatch(/^Grey's Anatomy S23 E06 · /);
  });

  it('is empty without shows', () => {
    expect(upNextProps({ up_next: [], next_airing: null })).toMatchObject({ state: 'empty', items: [], url: 'metareel:///tv' });
  });
});

describe('newTicks', () => {
  const row = { title: 'A', line: 'S00 E01', show: '1', season: 0, episode: 1 };
  const props = (items: object[]) => ({ state: 'ok', items, airing: '', url: '' }) as never;

  it('finds ticks the app has not queued, a special (season 0) included', () => {
    expect(newTicks(props([{ ...row, tickedAt: 'T' }, row, { ...row, episode: 2, tickedAt: 'T', queued: true }]))).toEqual([
      { title: 'A', show: '1', season: 0, episode: 1, tickedAt: 'T' },
    ]);
  });

  it('has none in a widget drawn by an older app, or none at all', () => {
    expect(newTicks(props([{ title: 'A', line: 'S1E1' }]))).toEqual([]);
    expect(newTicks(null)).toEqual([]);
  });
});

describe('breakEvenProps', () => {
  it('shows the month against the break-even count and the balance', () => {
    const p = breakEvenProps({ subscription: { plan: 'A-List', currency: 'USD', watches_this_month: 3, break_even_watches: 4, saved_minor: 4210 } });
    expect(p).toMatchObject({ state: 'ok', plan: 'A-List', progressLabel: '3 of 4 films this month', progress: 0.75 });
    expect(p.balance).toMatch(/^Saved .*42\.10 so far$/);
    const over = breakEvenProps({ subscription: { plan: 'A-List', currency: 'USD', watches_this_month: 6, break_even_watches: 4, saved_minor: -500 } });
    expect(over.progress).toBe(1);
    expect(over.balance).toMatch(/5\.00 more than tickets so far$/);
  });

  it('is empty without a plan', () => {
    expect(breakEvenProps({ subscription: null }).state).toBe('empty');
  });
});

// A widget runs on its own in a runtime that knows the components by their own
// names: one imported under another draws nothing.
it('no widget renames a component', () => {
  for (const dir of ['widgets', 'nowshowing']) {
    for (const f of readdirSync(join(__dirname, '..', dir)).filter((n) => n.endsWith('.tsx'))) {
      const imports = readFileSync(join(__dirname, '..', dir, f), 'utf8').match(/import \{[^}]*\} from '@expo\/ui[^']*'/g) ?? [];
      expect([f, imports.filter((i) => / as /.test(i))]).toEqual([f, []]);
    }
  }
});
