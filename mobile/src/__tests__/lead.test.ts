import { choosePick, leadPicks, NEW_VISIT, passOver, pickFacts } from '@/data/lead';

jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: { getItemSync: () => null, setItemSync: () => {} } }));

const TODAY = '2026-12-24';
const show = (id: string, over: object = {}) => ({
  tmdb_id: id,
  title: `Show ${id}`,
  stage: 'watching' as const,
  watched_episodes: 3,
  last_watched_at: '2026-12-10 20:00:00',
  next_episode: { season_number: 1, episode_number: 4, name: 'Four', air_date: '2025-01-01' },
  ...over,
});
const airs = (air_date: string) => ({ next_episode: { season_number: 2, episode_number: 1, name: 'New', air_date } });
const film = (id: string, over: object = {}) => ({ tmdb_kind: 'movie' as const, tmdb_id: id, title: `Film ${id}`, status: 'watchlist' as const, release_date: '2026-01-01', ...over });
const on = (id: string, mine = true) => ({ tmdb_kind: 'movie', tmdb_id: id, on_my_services: mine, provider_name: 'Netflix' });
const now = { kind: 'movie' as const, id: '9', title: 'Now', poster: '', venue: 'Home', startMs: 0, runtime: 100 };

it('orders the picks and says why each was picked', () => {
  const picks = leadPicks({
    today: TODAY,
    now,
    shows: [show('1'), show('2', { last_watched_at: '2026-12-23 20:00:00' }), show('3', airs('2026-12-22')), show('4', airs('2026-12-24'))],
    watchlist: [film('20'), film('21')],
    streaming: [on('21'), on('20')],
  });
  expect(picks.filter((p) => !p.spare).map((p) => [p.key, p.reason])).toEqual([
    ['movie:9', 'Now showing'],
    ['tv:4', 'New episode · aired today'],
    ['tv:3', 'New episode · aired 2 days ago'],
    ['tv:2', expect.stringMatching(/^Carry on · last watched /)],
    ['movie:20', 'Streaming now · on your watchlist'],
    ['movie:21', 'Streaming now · on your watchlist'],
  ]);
});

it('leaves out what it should not suggest', () => {
  const picks = leadPicks({
    today: TODAY,
    shows: [
      show('1', { ...airs('2026-12-21'), last_watched_at: null, stage: 'not_started' }), // aired three days ago
      show('2', { ...airs('2026-12-25'), last_watched_at: null }), // still to air
      show('3', { ...airs('2026-12-24'), stage: 'on_hold' }),
      show('4', { ...airs('2026-12-24'), stage: 'dropped' }),
      show('5', { stage: 'caught_up', next_episode: null }),
    ],
    watchlist: [film('20'), film('21'), film('22', { release_date: '2027-01-01' })],
    streaming: [on('20', false), on('22')],
  });
  expect(picks).toEqual([]);
});

it('steps through every pick once, then has nothing else', () => {
  const picks = leadPicks({ today: TODAY, shows: [show('1'), show('2')], watchlist: [film('20'), film('21')], streaming: [on('20'), on('21')] });
  const seen: string[] = [];
  let visit = NEW_VISIT;
  for (;;) {
    const { pick, more } = choosePick(picks, visit);
    seen.push(pick!.key);
    if (!more) break;
    visit = passOver(visit, pick!.key);
  }
  expect(seen).toEqual(['tv:1', 'movie:20', 'movie:21']);
  expect(choosePick([], NEW_VISIT)).toEqual({ pick: undefined, more: false });
});

it('keeps the card when refreshed data reorders the picks, but not when a film starts showing', () => {
  const first = leadPicks({ today: TODAY, shows: [show('1'), show('2', { last_watched_at: '2026-12-01 20:00:00' })] });
  const visit = { ...NEW_VISIT, at: choosePick(first, NEW_VISIT).pick!.key };
  expect(visit.at).toBe('tv:1');
  const shows = [show('1'), show('2', { last_watched_at: '2026-12-24 20:00:00' })];
  expect(choosePick(leadPicks({ today: TODAY, shows }), visit).pick!.key).toBe('tv:1');
  expect(choosePick(leadPicks({ today: TODAY, shows, now }), visit).pick!.key).toBe('movie:9');
});

it('says the facts of each kind', () => {
  const [tv, movie] = leadPicks({ today: TODAY, shows: [show('1')], watchlist: [film('20')], streaming: [on('20')], hides: { details: true, names: false } });
  expect(pickFacts(tv, {})).toBe('S01 E04 · Four');
  expect(pickFacts(leadPicks({ today: TODAY, shows: [show('1')] })[0], {})).toBe('S01 E04');
  expect(pickFacts(movie, { runtime: '2h 37m', imdb: 8.2 })).toBe('2h 37m · IMDb 8.2 · on Netflix');
  expect(pickFacts(movie, {})).toBe('on Netflix');
});
