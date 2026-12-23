jest.mock('expo-sqlite/kv-store', () => ({ getItemSync: () => null, setItemSync: () => {} }));
const mockGet = jest.fn();
jest.mock('@/auth/session', () => ({ api: { GET: (...a: unknown[]) => mockGet(...a) } }));
let mockQuery: { queryFn: (c: object) => Promise<{ titles: object[] }> } | undefined;
jest.mock('@tanstack/react-query', () => ({ useQuery: (q: typeof mockQuery) => ((mockQuery = q), {}) }));
jest.mock('@/api/client', () => ({ unwrap: (r: { data: unknown }) => r.data }));

// eslint-disable-next-line import/first -- the mocks above must come first
import { changeText, isYours, movement, providerName, useLibrary } from '@/data/scope';

test('chart movement reads like the web', () => {
  expect(changeText(movement({ rank: 2, previous_rank: 5, days_in_top10: 4 }))).toBe('▲ 3');
  expect(changeText(movement({ rank: 6, previous_rank: 5, days_in_top10: 4 }))).toBe('▼ 1');
  expect(changeText(movement({ rank: 5, previous_rank: 5, days_in_top10: 4 }))).toBe('–');
  expect(changeText(movement({ rank: 1, previous_rank: null, days_in_top10: 1 }))).toBe('New');
  expect(changeText(movement({ rank: 9, previous_rank: null, days_in_top10: 7 }))).toBe('Back');
});

test('what counts as yours', () => {
  expect(isYours({ watch_count: 1 })).toBe(true);
  expect(isYours({ favorite: true })).toBe(true);
  expect(isYours({ status: 'watchlist' })).toBe(true);
  expect(isYours({ status: 'not_interested' })).toBe(false);
  expect(isYours({ status: 'not_interested', watch_count: 2 })).toBe(true);
  expect(isYours({})).toBe(false);
  expect(providerName('amazon-prime')).toBe('Prime Video');
  expect(providerName('itunes')).toBe('Buy or Rent');
  expect(providerName('crunchy-roll')).toBe('Crunchy Roll');
});

test('the library is read past the first 200 titles', async () => {
  const all = Array.from({ length: 450 }, (_, i) => ({ tmdb_kind: 'movie', tmdb_id: String(i) }));
  mockGet.mockImplementation(async (_path: string, o: { params: { query: { limit: number; offset: number } } }) => {
    const { limit, offset } = o.params.query;
    return { data: { titles: all.slice(offset, offset + limit), total: all.length } };
  });
  useLibrary();
  expect((await mockQuery!.queryFn({})).titles).toHaveLength(450);
  expect(mockGet).toHaveBeenCalledTimes(3);
});
