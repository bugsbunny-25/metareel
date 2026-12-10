import { queryClient } from '@/query/client';
import { PRESS_PREFETCH_DELAY, pressPrefetch } from '@/data/prefetch';

jest.mock('@/auth/session', () => ({ api: { GET: jest.fn() } }));

describe('pressPrefetch', () => {
  let prefetch: jest.SpyInstance;
  beforeEach(() => {
    jest.useFakeTimers();
    prefetch = jest.spyOn(queryClient, 'prefetchQuery').mockResolvedValue(undefined);
    queryClient.setQueryData(['preferences'], {
      preferences: { country: 'GB' },
    });
  });
  afterEach(() => {
    jest.useRealTimers();
    prefetch.mockRestore();
    queryClient.clear();
  });

  test('a finger held past the delay prefetches the overview, keyed as the screen asks', () => {
    const h = pressPrefetch('movie', '603');
    h.onPressIn!();
    jest.advanceTimersByTime(PRESS_PREFETCH_DELAY - 1);
    expect(prefetch).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(prefetch).toHaveBeenCalledTimes(1);
    expect(prefetch.mock.calls[0][0].queryKey).toEqual(['title', 'movie', '603', 'GB']);
  });

  test('a scroll that takes the touch (press-out before the delay) prefetches nothing', () => {
    for (const id of ['1', '2', '3', '4']) {
      const h = pressPrefetch('tv', id);
      h.onPressIn!();
      jest.advanceTimersByTime(40);
      h.onPressOut!();
    }
    jest.advanceTimersByTime(1000);
    expect(prefetch).not.toHaveBeenCalled();
  });

  test('a new press replaces one still waiting', () => {
    pressPrefetch('movie', '1').onPressIn!();
    jest.advanceTimersByTime(50);
    pressPrefetch('movie', '2').onPressIn!();
    jest.advanceTimersByTime(PRESS_PREFETCH_DELAY);
    expect(prefetch).toHaveBeenCalledTimes(1);
    expect(prefetch.mock.calls[0][0].queryKey).toEqual(['title', 'movie', '2', 'GB']);
  });

  test('no handlers without a title', () => {
    expect(pressPrefetch('movie', null)).toEqual({});
    expect(pressPrefetch('person', '5')).toEqual({});
  });
});
