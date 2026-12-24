import { gapBefore, gapText, offersGap, passedGap } from '@/data/ahead';
import { mergeServices, serviceOf } from '@/data/services';
import { airedOf, guessCountry, nameSome, opensItself, popularOn, stepsFor } from '@/data/setup';
import { detailsHidden, episodeName, HIDE_ALL, hidesFrom, nameAfterCode } from '@/data/spoilers';
import { type FilmRow, type Filters, filterRows, genresOf, mostLimiting, NO_FILTERS, savedChoice, sortRows, unknownText } from '@/data/watchlist-filter';

// The rules shared with the web app (app/src/lib/*.test.js has the same cases).
jest.mock('@/auth/session', () => ({ api: {}, currentSession: () => ({}) }));
jest.mock('@/auth/user-data', () => ({ AHEAD_KEY: 'ahead', SETUP_KEY: 'setup' }));
jest.mock('expo-sqlite/kv-store', () => {
  const box = new Map<string, string>();
  return { __esModule: true, default: { getItemSync: (k: string) => box.get(k) ?? null, setItemSync: (k: string, v: string) => box.set(k, v), removeItemSync: (k: string) => box.delete(k) } };
});

describe('spoilers', () => {
  const ahead = { episode_number: 4, name: 'The Reveal', watch_count: 0 };
  const seen = { ...ahead, watch_count: 1 };
  it('hides details by default for what you haven’t seen, not names', () => {
    const h = hidesFrom({});
    expect(detailsHidden(ahead, h)).toBe(true);
    expect(detailsHidden(seen, h)).toBe(false);
    expect(episodeName(ahead, h)).toBe('The Reveal');
  });
  it('follows the switches', () => {
    expect(detailsHidden(ahead, hidesFrom({ hide_spoilers: false }))).toBe(false);
    const h = hidesFrom({ hide_episode_names: true });
    expect([episodeName(ahead, h), episodeName(seen, h), nameAfterCode(ahead, h), nameAfterCode(seen, h)]).toEqual(['Episode 4', 'The Reveal', '', 'The Reveal']);
  });
  it('lets nothing slip out before the preferences are in', () => expect(hidesFrom(undefined)).toEqual(HIDE_ALL));
});

describe('ticking ahead', () => {
  const ep = (season_number: number, episode_number: number, watch_count = 0, air_date: string | null = '2026-01-01') => ({ season_number, episode_number, watch_count, air_date });
  const seasons = [
    { season_number: 0, episodes: [ep(0, 1)] },
    { season_number: 1, episodes: [ep(1, 1, 1), ep(1, 2)] },
    { season_number: 2, episodes: [ep(2, 1, 1), ep(2, 2), ep(2, 3, 0, null), ep(2, 4)] },
  ];
  it('counts earlier seasons, not specials, watched or unaired ones', () => {
    const gap = gapBefore(seasons, 2, 4, '2026-06-01');
    expect(gapText(gap, 2)).toBe('S1 E2 and E2 aren’t ticked');
    expect(gapBefore(seasons, 0, 2, '2026-06-01')).toEqual([]);
    expect(gapText(Array.from({ length: 11 }, (_, i) => ep(1, i + 1)), 1)).toBe('11 earlier episodes aren’t ticked');
  });
  it('stops for a show after two let pass', () => {
    passedGap('1');
    expect(offersGap('1')).toBe(true);
    passedGap('1');
    expect([offersGap('1'), offersGap('2')]).toEqual([false, true]);
  });
});

describe('watchlist filters', () => {
  const row = (title: string, x: Partial<FilmRow> = {}): FilmRow => ({ title, runtime: 100, genres: [], imdb: 7, added: 1, streaming: false, mine: false, cinema: false, ...x });
  const rows = [
    row('Short', { runtime: 80, genres: ['Comedy'], mine: true, streaming: true, added: 3 }),
    row('Mid', { runtime: 119, genres: ['Animation', 'Family'], imdb: 8.2, added: 2 }),
    row('Long', { runtime: 160, genres: ['Drama'], imdb: null, streaming: true, added: 1 }),
    row('Unknown', { runtime: null, genres: ['Comedy'], added: 4 }),
  ];
  const f = (x: Partial<Filters>): Filters => ({ ...NO_FILTERS, ...x });
  const titles = (x: Partial<Filters>) => filterRows(rows, f(x)).rows.map((t) => t.title);
  it('narrows by each, two genres meaning either', () => {
    expect(titles({ length: '120' })).toEqual(['Short', 'Mid']);
    expect(titles({ length: 'long' })).toEqual(['Long']);
    expect(titles({ genres: ['Comedy', 'Animation'] })).toEqual(['Short', 'Mid', 'Unknown']);
    expect(titles({ where: 'mine' })).toEqual(['Short']);
    expect(titles({ imdb: '8' })).toEqual(['Mid']);
  });
  it('counts what is left out only for want of a fact', () => {
    const { unknown } = filterRows(rows, f({ length: '120' }));
    expect(unknown).toEqual({ length: 1 });
    expect(unknownText(unknown)).toBe('1 without a known length');
  });
  it('names the filter that hides the most', () => {
    expect(mostLimiting(rows, f({ length: '90', imdb: '8' }))).toEqual({ key: 'length', n: 1 });
    expect(mostLimiting(rows, f({ where: 'cinema' }))).toEqual({ key: 'where', n: 4 });
  });
  it('sorts unknowns last and lists genres by how common they are', () => {
    expect(sortRows(rows, 'short').map((t) => t.title)).toEqual(['Short', 'Mid', 'Long', 'Unknown']);
    expect(genresOf(rows)[0]).toBe('Comedy');
  });
  it('reads back only what it knows', () => {
    expect(savedChoice('{"length":"120","genres":["Drama",3],"where":"moon","sort":"rated"}')).toEqual({ filters: f({ length: '120', genres: ['Drama'] }), sort: 'rated' });
    expect(savedChoice('nonsense')).toEqual({ filters: NO_FILTERS, sort: 'added' });
  });
});

describe('services', () => {
  const paramount = [
    { provider_id: 2616, provider_name: 'Paramount Plus Essential', logo_path: '/ess.jpg', url: 'https://ess' },
    { provider_id: 531, provider_name: 'Paramount Plus', logo_path: '/p.jpg', url: 'https://p' },
    { provider_id: 582, provider_name: 'Paramount+ Amazon Channel', logo_path: '/a.jpg', url: 'https://a' },
  ];
  it('makes plans and channels one service, the way you pay for first', () => {
    const all = mergeServices([{ provider_id: 8, provider_name: 'Netflix', url: 'https://n' }, ...paramount], { paid: [582] });
    expect(all.map((s) => s.name)).toEqual(['Paramount+', 'Netflix']);
    expect(all[0]).toMatchObject({ mine: true, link: 'https://a', logo: '/p.jpg' });
    expect(all[0].ways).toHaveLength(3);
  });
  it('uses the service’s own name', () =>
    expect(['Amazon Prime Video with Ads', 'Peacock Premium Plus', 'HBO Max Amazon Channel'].map((provider_name) => serviceOf({ provider_name }))).toEqual(['Prime Video', 'Peacock', 'HBO Max']));
});

describe('setup', () => {
  const show = { kind: 'tv' as const, id: '1', title: 'Show' };
  it('opens itself only for an account with nothing in it, or one it was filling', () => {
    expect(opensItself({ done: false, empty: true, saved: null })).toBe(true);
    expect(opensItself({ done: false, empty: false, saved: null })).toBe(false);
    expect(opensItself({ done: false, empty: false, saved: { step: 'far', picked: [show] } })).toBe(true);
    expect(opensItself({ done: false, empty: false, saved: { step: 'far', picked: [], again: true } })).toBe(false);
    expect(opensItself({ done: true, empty: true, saved: null })).toBe(false);
  });
  it('asks how far you are only about shows', () => {
    expect(stepsFor([{ ...show, kind: 'movie' }])).toEqual(['where', 'titles', 'last']);
    expect(stepsFor([show])).toEqual(['where', 'titles', 'far', 'last']);
  });
  it('guesses the country only where there are charts', () => {
    expect([guessCountry('IN', 'GB', ['GB'], 'US'), guessCountry(undefined, 'GB', ['GB'], 'US'), guessCountry(undefined, 'LI', ['GB'], 'US')]).toEqual(['IN', 'GB', 'US']);
  });
  it('offers what charts on the services picked, shows and films in turn', () => {
    const e = (kind: 'movie' | 'tv', id: string, rank: number, provider = 'netflix') => ({ kind, id, title: id, rank, provider, poster: '/p.jpg' });
    expect(popularOn([e('movie', '1', 1), e('movie', '2', 2), e('tv', '3', 4), e('tv', '3', 2, 'hulu'), e('tv', '4', 1, 'disney')], ['netflix', 'hulu']).map((x) => x.id)).toEqual(['3', '1', '2']);
    expect(nameSome(['A', 'B', 'C', 'D'])).toBe('A, B and 2 more');
    expect(airedOf([{ season_number: 0, episodes: [{ air_date: '2020-01-01' }] }, { season_number: 1, episodes: [{ air_date: '2020-01-01' }, { air_date: '2030-01-01' }, { air_date: null }] }], '2026-01-01')).toHaveLength(1);
  });
});
