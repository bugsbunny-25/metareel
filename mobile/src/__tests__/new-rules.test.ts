import { breakouts, byDay, climbers, type Coming, comingUp, countryText, dayAgo, elsewhereTitles, myServices, newTitles } from '@/data/discover';
import { filmRows } from '@/data/film-rows';
import { listSummary, moved, sortTitles } from '@/data/list-order';
import { planToPayOff, yearSentence } from '@/data/you';
import { aside, landing } from '@/layout/DragList';
import { shortDay, shortDayOf, weekdayDay } from '@/lib/format';
import { inListShown, listTitlesShown } from '@/offline/lists';
import type { OutboxItem } from '@/offline/outbox';
import { settleList } from '@/offline/settle';

// Rules of Discover, lists and the You page that need no screen.
jest.mock('@/auth/session', () => ({ api: {}, currentSession: () => ({}) }));
jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: { getItemSync: () => null, setItemSync: () => undefined, removeItemSync: () => undefined } }));

const TODAY = '2026-12-10';
const names = new Map([['US', 'United States'], ['GB', 'United Kingdom'], ['NL', 'Netherlands'], ['IN', 'India']]);
const NETFLIX = { slug: 'netflix', name: 'Netflix' };
const HBO = { slug: 'hbo-max', name: 'HBO Max' };

describe('discover', () => {
  it('takes the services you pay for, else the most used one', () => {
    const rotation = [
      { provider_id: 8, provider_ids: [8, 1796], provider_name: 'Netflix', chart_provider: 'netflix' },
      { provider_id: 1899, provider_name: 'HBO Max', chart_provider: 'hbo-max' },
      { provider_id: 5, provider_name: 'No charts' },
    ] as Parameters<typeof myServices>[0];
    expect(myServices(rotation, [1899])).toMatchObject({ services: [HBO], chosen: true });
    // Its cheaper plan is the same service.
    expect(myServices(rotation, [1796]).services).toEqual([NETFLIX]);
    expect(myServices(rotation, [])).toMatchObject({ services: [NETFLIX], chosen: false });
  });

  it('lists what is new by day, services taking turns, each title once', () => {
    const item = (tmdb_id: string, date: string, o = {}) => ({ kind: 'movie', tmdb_id, title: `T${tmdb_id}`, date, ...o });
    const list = newTitles(
      [
        { service: NETFLIX, items: [item('1', TODAY), item('2', TODAY), item('3', '2026-12-09')] },
        { service: HBO, items: [item('4', TODAY, { kind: 'tv', season_number: 2 }), item('1', TODAY)] },
      ] as Parameters<typeof newTitles>[0],
      TODAY,
    );
    expect(list.map((t) => t.id)).toEqual(['1', '4', '2', '3']);
    expect(list.map((t) => t.line)).toEqual(['Film · Today', 'Season 2 · Today', 'Film · Today', 'Film · Yesterday']);
    expect(dayAgo('2026-12-05', TODAY)).toBe('Sat');
  });

  it('says why a title breaks out, in words', () => {
    const b = (tmdb_id: string, movement: string) => ({ tmdb_kind: 'tv', tmdb_id, name: 'X', countries: [{ country: 'IN', rank: 4, movement }, { country: 'GB', rank: 1, movement: 'entered' }] });
    const list = breakouts([b('1', 'entered'), b('2', 'up')] as Parameters<typeof breakouts>[0], names);
    expect(list.map((x) => x.reason)).toEqual(['New in the Top 10 in 2 countries this week, #1 in the UK', 'Rising in the Top 10 in 2 countries this week, #1 in the UK']);
    expect([countryText('NL', names), countryText('IN', names), countryText('ZZ', names)]).toEqual(['the Netherlands', 'India', 'ZZ']);
  });

  it('names the best place elsewhere', () => {
    const [t] = elsewhereTitles([{ kind: 'movie', tmdb_id: '1', title: 'A', countries: [{ country: 'IN', best_rank: 5 }, { country: 'NL', best_rank: 2 }] }] as Parameters<typeof elsewhereTitles>[0], names);
    expect(t.line).toBe('#2 in the Netherlands');
  });

  it('puts a show’s episodes before its announced season, keeps to your services, and drops the past', () => {
    const offers = [{ provider_id: 8, provider_name: 'Netflix' }];
    const calendar = [
      { air_date: '2026-12-11', tmdb_id: '1', title: 'Show', season_number: 1, episodes: [{ episode_number: 1 }, { episode_number: 3 }], offers },
      { air_date: '2026-12-11', tmdb_id: '2', title: 'Other service', season_number: 1, episodes: [{ episode_number: 1 }], offers: [{ provider_id: 99, provider_name: 'Else' }] },
      { air_date: '2026-12-09', tmdb_id: '3', title: 'Past', season_number: 1, episodes: [{ episode_number: 1 }], offers },
    ];
    const upcoming = [{ service: NETFLIX, items: [{ kind: 'tv', tmdb_id: '1', title: 'Show', date: '2026-12-11', season_number: 1 }, { kind: 'movie', tmdb_id: '9', title: 'Film', date: TODAY }] }];
    const list = comingUp({ calendar, upcoming, families: new Map(), only: new Set(['Netflix']) } as unknown as Parameters<typeof comingUp>[0], TODAY);
    expect(list.map((c) => [c.date, c.title, c.what])).toEqual([[TODAY, 'Film', 'Film'], ['2026-12-11', 'Show', 'S01 E01–E03']]);
  });

  it('puts yours first within a day', () => {
    const c = (id: string, date: string) => ({ id, date }) as Coming;
    const days = byDay([c('1', TODAY), c('2', TODAY), c('3', '2026-12-11')], (x) => x.id === '2');
    expect(days.map((d) => d.items.map((x) => x.id))).toEqual([['2', '1'], ['3']]);
  });

  it('ranks climbs by how far, a title once', () => {
    const r = (provider: string, tmdb_id: string, rank: number, previous_rank: number | null) => ({ provider, tmdb_id, name: tmdb_id, kind: 'movie', rank, previous_rank, days_in_top10: 5 });
    const list = climbers({ movies: [r('netflix', '1', 3, 5), r('hbo-max', '1', 2, 9), r('netflix', '2', 1, 4), r('netflix', '3', 6, 2)] } as Parameters<typeof climbers>[0]);
    expect(list.map((c) => [c.id, c.by, c.provider])).toEqual([['1', 7, 'hbo-max'], ['2', 3, 'netflix']]);
  });
});

describe('the films on your watchlist', () => {
  it('knows where each can be watched; one plan of yours is enough', () => {
    const streaming_now = [
      { tmdb_kind: 'movie', tmdb_id: '1', on_my_services: true },
      { tmdb_kind: 'movie', tmdb_id: '1', on_my_services: false },
      { tmdb_kind: 'movie', tmdb_id: '2', on_my_services: false },
      { tmdb_kind: 'tv', tmdb_id: '3', on_my_services: true },
    ];
    const rows = filmRows(['1', '2', '3'].map((tmdb_id) => ({ tmdb_id, title: tmdb_id })) as Parameters<typeof filmRows>[0], { streaming_now } as Parameters<typeof filmRows>[1], [{ tmdb_id: '3' }]);
    expect(rows.map((r) => [r.streaming, r.mine, r.cinema])).toEqual([[true, true, false], [true, false, false], [false, false, true]]);
  });
});

type T = Parameters<typeof sortTitles>[0][number];
const title = (tmdb_id: string, o: Partial<T> = {}) => ({ tmdb_kind: 'movie', tmdb_id, title: tmdb_id, seen: false, aired_episodes: 0, added_at: '2026-01-01', ...o }) as T;
const queued = (o: object, more: object = {}) => ({ id: 1, kind: 'list', status: 'pending', createdAt: 0, meta: { list: 7, tmdb_kind: 'movie', on: true, ...o }, ...more }) as unknown as OutboxItem;

describe('lists', () => {
  it('sorts with unknowns last', () => {
    const list = [title('a', { runtime: undefined, imdb_rating: 8 }), title('b', { runtime: 90 }), title('c', { runtime: 80, imdb_rating: 9 })];
    expect(sortTitles(list, 'short').map((t) => t.tmdb_id)).toEqual(['c', 'b', 'a']);
    expect(sortTitles(list, 'rated').map((t) => t.tmdb_id)).toEqual(['c', 'a', 'b']);
  });
  it('moves one title, and never out of the list', () => {
    expect(moved([1, 2, 3, 4], 0, 2)).toEqual([2, 3, 1, 4]);
    expect(moved([1, 2, 3], 2, 0)).toEqual([3, 1, 2]);
    expect(moved([1, 2, 3], 0, 3)).toEqual([1, 2, 3]);
  });
  it('sums up, a show counting its aired episodes', () => {
    const hours = (m: number) => `${m / 60} h`;
    expect(listSummary([title('1', { runtime: 120, seen: true }), title('2', { tmdb_kind: 'tv', runtime: 60, aired_episodes: 3 })], hours)).toBe('2 titles · 1 seen · 5 h');
    expect(listSummary([title('1')], hours)).toBe('1 film · 0 seen');
  });
  it('shows queued changes, not refused ones or another list’s', () => {
    const items = [queued({ tmdb_id: '2', title: 'Two' }), queued({ tmdb_id: '1', on: false })];
    expect(listTitlesShown(items, 7, [title('1'), title('3')]).map((t) => t.tmdb_id)).toEqual(['3', '2']);
    expect(listTitlesShown(items, 8, [title('1')]).map((t) => t.tmdb_id)).toEqual(['1']);
    expect(inListShown(items, 7, 'movie', '2', false)).toBe(true);
    expect(inListShown([queued({ tmdb_id: '2' }, { status: 'failed' })], 7, 'movie', '2', false)).toBe(false);
  });
  it('puts a title taken out back where it was', () =>
    expect(listTitlesShown([queued({ tmdb_id: '2', position: 1 })], 7, [title('1'), title('3')]).map((t) => t.tmdb_id)).toEqual(['2', '1', '3']));
  it('refetches the list and the lists before a queued change goes', async () => {
    const invalidate = jest.fn().mockResolvedValue(undefined);
    await settleList(queued({ tmdb_id: '2' }), invalidate);
    expect(invalidate.mock.calls).toEqual([[['list', 7]], [['lists']]]);
  });
});

describe('dragging a row', () => {
  it('lands within the list', () => {
    expect([landing(1, 130, 60, 5), landing(1, -500, 60, 5), landing(1, 9000, 60, 5), landing(2, 20, 60, 5)]).toEqual([3, 0, 4, 2]);
  });
  it('moves only the rows between, and not the one held', () => {
    const at = (from: number, over: number) => [0, 1, 2, 3].map((i) => aside(i, from, over, 60));
    expect(at(0, 2)).toEqual([0, -60, -60, 0]);
    expect(at(3, 1)).toEqual([0, 60, 60, 0]);
    expect(at(-1, 2)).toEqual([0, 0, 0, 0]);
  });
});

describe('the You page', () => {
  it('says the year in one sentence', () => {
    const s = (o: object) => yearSentence(o as Parameters<typeof yearSentence>[0]);
    expect(s({ this_year_episodes: 168, this_year_movies: 1, this_year: { minutes: 13_140 }, streak: { current: 12 } })).toBe('This year: 168 episodes, 1 film, 9 days 3 hours. 12 days in a row.');
    expect(s({ this_year_movies: 2, this_year: { minutes: 40 }, streak: { current: 1 } })).toBe('This year: 2 films.');
    expect(s({})).toBe('Nothing logged this year yet.');
  });
  it('names a plan only while it hasn’t paid for itself', () => {
    expect(planToPayOff([{ active: false, break_even_watches: 3, months: [{ watches: 1 }] }, { active: true, break_even_watches: 2, months: [{ watches: 5 }, { watches: 1 }] }])).toEqual({ need: 2, done: 1 });
    expect(planToPayOff([{ active: true, break_even_watches: 2, months: [{ watches: 2 }] }])).toBeNull();
  });
});

test('one date format, with the year only when it is another', () => {
  const now = new Date(2026, 11, 10);
  expect([shortDay('2026-12-09', now), shortDay('2025-12-09', now)]).toEqual(['Dec 9', 'Dec 9, 2025']);
  expect(weekdayDay(new Date(2026, 11, 9), now)).toMatch(/^Wed/);
  // A time falls on the day it had where it was watched.
  expect(shortDayOf('2026-12-09 20:00:00', 'Asia/Kolkata', now)).toBe('Dec 10');
  expect(shortDayOf('2026-12-09 20:00:00', 'America/New_York', now)).toBe('Dec 9');
  expect(shortDayOf(undefined)).toBe('');
});
