import { type LibraryState, offersWatchlist, type Progress, titleState, watchedDay } from '@/data/title-state';
import type { OutboxItem } from '@/offline/outbox';

const state = (kind: 'movie' | 'tv', server: LibraryState | null, progress?: Progress) => titleState(kind, '7', server, [], progress);

const year = new Date().getFullYear();

describe('a film', () => {
  test('never touched: nothing to say, and the watchlist is offered', () => {
    const s = state('movie', null);
    expect(s).toMatchObject({ watched: false, started: false, onWatchlist: false, text: '' });
    expect(offersWatchlist(s)).toBe(true);
  });
  test('watched: says so with your rating and the day, and the watchlist is not offered', () => {
    const s = state('movie', { watch_count: 1, status: '', rating: 8, last_watched_at: `${year}-06-12 12:00:00` });
    expect(s.text).toBe(`Watched · ★★★★ · ${watchedDay(`${year}-06-12T12:00:00Z`)}`);
    expect(s.watched).toBe(true);
    expect(offersWatchlist(s)).toBe(false);
  });
  test('completed without a logged watch still counts as watched', () => {
    expect(state('movie', { status: 'completed' }).text).toBe('Watched');
  });
  test('several watches are counted', () => {
    expect(state('movie', { watch_count: 2 }).text).toBe('Watched twice');
    expect(state('movie', { watch_count: 3 }).text).toBe('Watched 3 times');
  });
  test('on the watchlist, seen or not', () => {
    expect(state('movie', { status: 'watchlist' }).text).toBe('On your watchlist');
    const again = state('movie', { status: 'watchlist', watch_count: 2, rating: 8 });
    expect(again).toMatchObject({ watched: true, onWatchlist: true, text: 'Watched twice · to see again' });
    expect(offersWatchlist(again)).toBe(true);
  });
});

describe('a show', () => {
  test('part-way: how far, and no watchlist', () => {
    const s = state('tv', { status: 'watching', watch_count: 17, episodes_watched: 17 }, { watched_episodes: 17, aired_episodes: 18 });
    expect(s).toMatchObject({ watched: false, started: true, text: 'Watching · 17 of 18', short: 'Watching' });
    expect(offersWatchlist(s)).toBe(false);
  });
  test('the counts fall back to what the library knows', () => {
    expect(state('tv', { status: 'watching', episodes_watched: 3 }).text).toBe('Watching · 3 episodes');
  });
  test('nothing aired left: watched, until a new episode airs', () => {
    expect(state('tv', { status: 'completed', episodes_watched: 18 }, { watched_episodes: 18, aired_episodes: 18 })).toMatchObject({ watched: true, text: 'Watched · all 18' });
    expect(state('tv', { status: 'completed', episodes_watched: 18 }, { watched_episodes: 18, aired_episodes: 19 })).toMatchObject({ watched: false, text: 'Watching · 18 of 19' });
  });
  test('a status you chose is named, and one with nothing seen can go on the watchlist', () => {
    expect(state('tv', { status: 'dropped', episodes_watched: 2 }, { watched_episodes: 2, aired_episodes: 10 }).text).toBe('Dropped · 2 of 10');
    expect(offersWatchlist(state('tv', { status: 'dropped' }))).toBe(true);
  });
});

test('the day reads the server time as UTC, and names another year', () => {
  expect(watchedDay('2026-11-12 12:00:00', new Date('2026-12-01T12:00:00Z'))).toBe(watchedDay('2026-11-12T12:00:00Z', new Date('2026-12-01T12:00:00Z')));
  expect(watchedDay('2024-11-12 12:00:00', new Date('2026-12-01T12:00:00Z'))).toContain('2024');
  expect(watchedDay('nonsense')).toBe('');
  expect(watchedDay(null)).toBe('');
});

describe('changes still waiting to be sent', () => {
  const queued = (over: Partial<OutboxItem>): OutboxItem =>
    ({ id: 1, method: 'POST', path: '/x', label: 'x', createdAt: 0, attempts: 0, nextAttemptAt: 0, lastError: null, status: 'pending', ...over }) as OutboxItem;
  const log = (meta: object = {}) => queued({ kind: 'watch', meta: { tmdb_kind: 'movie', tmdb_id: '7', rating: 9, ...meta } });

  test('a queued log makes a film watched at once and takes it off the watchlist', () => {
    expect(titleState('movie', '7', { status: 'watchlist' }, [log()])).toMatchObject({ watched: true, onWatchlist: false, text: 'Watched · ★★★★½' });
  });
  test('putting it back on the watchlist after that log wins', () => {
    const again = queued({ id: 2, kind: 'watchlist', meta: { kind: 'movie', id: '7', on: true } });
    expect(titleState('movie', '7', null, [log(), again]).text).toBe('Watched · to see again');
  });
  test('a refused log, or another title, changes nothing', () => {
    expect(titleState('movie', '7', null, [{ ...log(), status: 'failed' }]).text).toBe('');
    expect(titleState('movie', '8', null, [log()]).text).toBe('');
  });
  test('a queued tick starts a show', () => {
    const tick = queued({ kind: 'episodes', meta: { show: '7', season: 1, episode: 1 } });
    expect(titleState('tv', '7', { status: 'watchlist' }, [tick])).toMatchObject({ started: true, onWatchlist: false, text: 'Watching' });
  });
});
