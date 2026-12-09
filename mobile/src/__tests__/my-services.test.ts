import { onMyServices } from '@/data/collections';

describe('onMyServices', () => {
  const films = [{ tmdb_id: '1' }, { tmdb_id: '2' }, { tmdb_id: '3' }];

  it('keeps the films on one of your services, in order', () => {
    const hits = [
      { tmdb_kind: 'movie', tmdb_id: '3', on_my_services: true },
      { tmdb_kind: 'movie', tmdb_id: '2', on_my_services: false },
      { tmdb_kind: 'movie', tmdb_id: '1', on_my_services: true },
    ];
    expect(onMyServices(films, hits).map((f) => f.tmdb_id)).toEqual(['1', '3']);
  });

  it('ignores a show with the same TMDB id', () => {
    expect(onMyServices(films, [{ tmdb_kind: 'tv', tmdb_id: '1', on_my_services: true }])).toEqual([]);
  });

  it('is empty when nothing is on your services', () => {
    expect(onMyServices(films, [])).toEqual([]);
  });
});
