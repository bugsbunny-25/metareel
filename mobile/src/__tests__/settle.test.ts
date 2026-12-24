import { MemoryStore, Outbox, type OutboxItem, type OutboxOp } from '@/offline/outbox';
import { SETTLE_MS, episodeQueued, settleEpisodes, settleWatch, settleWatchlist } from '@/offline/settle';

const tick = (show: string, season: number, episode: number, scope: 'episode' | 'up_to' = 'episode'): OutboxOp => ({
  kind: 'episodes',
  method: 'POST',
  path: `/api/v1/me/shows/${show}/watched`,
  label: `${show} S${season} E${episode}`,
  meta: { show, season, episode, scope },
});

const queued = (op: OutboxOp, id = 1, status: OutboxItem['status'] = 'pending'): OutboxItem => ({
  ...op,
  id,
  createdAt: 0,
  attempts: 0,
  nextAttemptAt: 0,
  lastError: null,
  status,
});

describe('settleEpisodes', () => {
  it('refetches the show and the show queue before the tick leaves the queue', async () => {
    const op = tick('95396', 1, 3);
    const invalidate = jest.fn(() => Promise.resolve());
    await settleEpisodes(op, [queued(op)], invalidate);
    expect(invalidate.mock.calls).toEqual([[['show', '95396']], [['episode', '95396']], [['shows']], [['library']]]);
  });

  it('leaves it to the last of several ticks for the same show', async () => {
    const a = tick('95396', 1, 3);
    const b = tick('95396', 1, 4);
    const invalidate = jest.fn(() => Promise.resolve());
    await settleEpisodes(a, [queued(a, 1), queued(b, 2)], invalidate);
    expect(invalidate).not.toHaveBeenCalled();
    await settleEpisodes(b, [queued(b, 2)], invalidate);
    expect(invalidate).toHaveBeenCalledTimes(4);
  });

  it("isn't held back by another show's tick or a refused one", async () => {
    const a = tick('95396', 1, 3);
    const invalidate = jest.fn(() => Promise.resolve());
    await settleEpisodes(a, [queued(a, 1), queued(tick('1399', 1, 1), 2), queued(tick('95396', 1, 9), 3, 'failed')], invalidate);
    expect(invalidate).toHaveBeenCalledTimes(4);
  });

  it("doesn't wait longer than SETTLE_MS for a slow refetch", async () => {
    jest.useFakeTimers();
    try {
      const op = tick('95396', 1, 3);
      let done = false;
      const settled = settleEpisodes(op, [queued(op)], () => new Promise(() => {})).then(() => {
        done = true;
      });
      await jest.advanceTimersByTimeAsync(SETTLE_MS - 1);
      expect(done).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      await settled;
      expect(done).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('never fails because a refetch did', async () => {
    const op = tick('95396', 1, 3);
    await expect(settleEpisodes(op, [queued(op)], () => Promise.reject(new Error('offline')))).resolves.toBeUndefined();
  });

  it('settles inside the send, so the tick reads as pending until the refetch is in', async () => {
    // The order the screens see: pending, then (refetched) watched, never neither.
    const events: string[] = [];
    const store = new MemoryStore();
    const outbox: Outbox = new Outbox(store, async (op) => {
      events.push(`send ${op.label}`);
      await settleEpisodes(op, outbox.items(), async (key) => {
        events.push(`refetch ${JSON.stringify(key)} while queued=${episodeQueued(outbox.items(), '95396', 1, 3)}`);
      });
      return { status: 201 };
    });
    outbox.enqueue(tick('95396', 1, 3));
    await outbox.flush();
    events.push(`after flush queued=${episodeQueued(outbox.items(), '95396', 1, 3)}`);
    expect(events).toEqual([
      'send 95396 S1 E3',
      'refetch ["show","95396"] while queued=true',
      'refetch ["episode","95396"] while queued=true',
      'refetch ["shows"] while queued=true',
      'refetch ["library"] while queued=true',
      'after flush queued=false',
    ]);
  });
});

describe('settleWatchlist', () => {
  it("refetches the title, the show and the watchlist, and doesn't wait longer than SETTLE_MS", async () => {
    jest.useFakeTimers();
    try {
      const invalidate = jest.fn(() => new Promise(() => {}));
      let done = false;
      const p = settleWatchlist({ kind: 'watchlist', method: 'PUT', path: '/x', label: 'x', meta: { kind: 'tv', id: '7' } }, invalidate).then(() => {
        done = true;
      });
      expect(invalidate.mock.calls).toEqual([[['my-title', 'tv', '7']], [['show', '7']], [['watchlist']], [['library']]]);
      await jest.advanceTimersByTimeAsync(SETTLE_MS);
      await p;
      expect(done).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('settleWatch', () => {
  const op = (kind: string): OutboxOp => ({ kind: 'watch', method: 'POST', path: '/x', label: 'x', meta: { tmdb_kind: kind, tmdb_id: '7' } });

  it('refetches what says the title is watched before the log leaves the queue', async () => {
    const invalidate = jest.fn(() => Promise.resolve());
    await settleWatch(op('movie'), invalidate);
    expect(invalidate.mock.calls).toEqual([[['my-title', 'movie', '7']], [['watchlist']], [['library']], [['diary']]]);
  });

  it("also refetches a show's page and the show queue", async () => {
    const invalidate = jest.fn(() => Promise.resolve());
    await settleWatch(op('tv'), invalidate);
    expect(invalidate.mock.calls).toEqual([[['my-title', 'tv', '7']], [['show', '7']], [['episode', '7']], [['shows']], [['watchlist']], [['library']], [['diary']]]);
  });
});

describe('episodeQueued', () => {
  const items = [queued(tick('95396', 2, 4, 'up_to'), 1), queued(tick('42', 1, 2), 2), queued(tick('1399', 1, 1), 3, 'failed')];

  it('matches the exact episode', () => {
    expect(episodeQueued(items, '42', 1, 2)).toBe(true);
    expect(episodeQueued(items, '42', 1, 3)).toBe(false);
  });

  it('matches episodes an "up to" mark covers, including earlier regular seasons', () => {
    expect(episodeQueued(items, '95396', 1, 3)).toBe(true);
    expect(episodeQueued(items, '95396', 0, 1)).toBe(false); // specials excluded
    expect(episodeQueued(items, '95396', 2, 1)).toBe(true);
    expect(episodeQueued(items, '95396', 2, 4)).toBe(true);
    expect(episodeQueued(items, '95396', 2, 5)).toBe(false);
    expect(episodeQueued(items, '95396', 3, 1)).toBe(false);
  });

  it('ignores refused writes and other shows', () => {
    expect(episodeQueued(items, '1399', 1, 1)).toBe(false);
    expect(episodeQueued(items, '', 1, 1)).toBe(false);
  });
});
