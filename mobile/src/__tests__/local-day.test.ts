import { localDay } from '@/data/collections';

// ShowView and EpisodeView decide "aired" by comparing an episode's air date
// with localDay(). The device's zone decides the day, not UTC: at 8 pm in
// Los Angeles it is already tomorrow in UTC, and tomorrow's episode hasn't aired.
//
// Jest can't switch the process zone per test, so these use local wall-clock
// times: whatever zone the tests run in, the day is the one on the clock.
// (In any zone but UTC, one of the two differs from the UTC day.)

const aired = (airDate: string, today: string) => airDate <= today;

describe('localDay', () => {
  it('is the wall-clock day late in the evening', () => {
    const evening = new Date(2026, 11, 9, 23, 30); // 23:30 on 9 December, local
    expect(localDay(evening)).toBe('2026-12-09');
    expect(aired('2026-12-10', localDay(evening))).toBe(false);
    expect(aired('2026-12-09', localDay(evening))).toBe(true);
  });

  it('is the wall-clock day just after midnight', () => {
    const night = new Date(2026, 11, 10, 0, 30); // 00:30 on 10 December, local
    expect(localDay(night)).toBe('2026-12-10');
    expect(aired('2026-12-10', localDay(night))).toBe(true);
  });

  it('pads single-digit months and days', () => {
    expect(localDay(new Date(2026, 0, 5, 12))).toBe('2026-01-05');
  });
});
