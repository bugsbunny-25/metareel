import { yearPicture } from '@/data/year-picture';

const year = {
  totals: { watches: 58, hours: 219.6, movie_watches: 46, episode_watches: 1 },
  streaks: { longest: 12 },
  most_watched: [
    { tmdb_kind: 'tv' as const, tmdb_id: '1', title: 'Quiz' },
    { tmdb_kind: 'movie' as const, tmdb_id: '2', title: 'No artwork' },
    { tmdb_kind: 'movie' as const, tmdb_id: '3', title: 'Heat' },
  ],
  spend: [{ currency: 'USD', total_minor: 1899 }],
  by_venue: [{ label: 'theater', watches: 4 }],
};
const posters: Record<string, string> = { 1: '/1.jpg', 3: '/3.jpg' };
const of = (t: { tmdb_id?: string }) => posters[t.tmdb_id ?? ''];

describe('yearPicture', () => {
  it('counts hours, films, episodes and the longest streak', () => {
    expect(yearPicture(year, of)).toEqual({
      hours: '220',
      hoursLabel: 'hours watched',
      numbers: [
        { value: '46', label: 'films' },
        { value: '1', label: 'episode' },
        { value: '12', label: 'day streak' },
      ],
      most: 'Quiz',
      posters: ['/1.jpg', '/3.jpg'],
    });
  });
  it('gives shows and films a poster in turn', () => {
    const t = (tmdb_kind: 'tv' | 'movie', tmdb_id: string) => ({ tmdb_kind, tmdb_id });
    const y = { totals: { watches: 9 }, most_watched: [t('tv', '1'), t('tv', '2'), t('tv', '3'), t('movie', '4'), t('movie', '5')] };
    expect(yearPicture(y, (x) => `/${x.tmdb_id}`)?.posters).toEqual(['/1', '/4', '/2', '/5']);
  });
  it('never says what you paid or where you were', () => {
    expect(JSON.stringify(yearPicture(year, of))).not.toMatch(/18|USD|theater/);
  });
  it('leaves out what is zero, and is nothing for an empty year', () => {
    expect(yearPicture({ totals: { watches: 1, hours: 1, movie_watches: 1 } }, of)?.numbers).toEqual([{ value: '1', label: 'film' }]);
    expect(yearPicture({ totals: { watches: 0 } }, of)).toBeNull();
    expect(yearPicture(undefined, of)).toBeNull();
  });
});
