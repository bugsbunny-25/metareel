import { heroArt } from '@/lib/hero-art';

const loading = { isPending: true, fetchStatus: 'fetching' };
const offline = { isPending: true, fetchStatus: 'paused' };
const failed = { isPending: false, fetchStatus: 'idle' }; // a 404 too
const loaded = (backdrop_path: string | null) => ({ isPending: false, fetchStatus: 'idle', data: { metadata: { backdrop_path } } });

test('the catalogue artwork comes first, then what is stored for an uncharted title', () => {
  expect(heroArt(loaded('/a.jpg'), '/b.jpg', failed)).toBe('/a.jpg');
  expect(heroArt(failed, '/b.jpg', loaded(null))).toBe('/b.jpg');
});

test('unknown until both have answered; none when they have, or offline', () => {
  expect(heroArt(loading, undefined, failed)).toBeUndefined();
  expect(heroArt(failed, undefined, loading)).toBeUndefined();
  expect(heroArt(failed, undefined, failed)).toBeNull();
  expect(heroArt(offline, undefined, offline)).toBeNull();
});
