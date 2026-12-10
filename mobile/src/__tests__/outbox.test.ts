import { backoffMs, classify, MemoryStore, NO_CONNECTION, Outbox, type OutboxItem, type OutboxOp } from '@/offline/outbox';
import { watchlistShown } from '@/offline/watchlist';

const op = (label: string): OutboxOp => ({ kind: 'watch', method: 'POST', path: '/api/v1/me/watches', body: { label }, label });

test('statuses are classified', () => {
  expect(classify(201)).toBe('done');
  expect(classify(200)).toBe('done');
  expect(classify(500)).toBe('retry');
  expect(classify(503)).toBe('retry');
  expect(classify(429)).toBe('retry');
  expect(classify(408)).toBe('retry');
  expect(classify(401)).toBe('retry'); // kept for after the next sign-in
  expect(classify(400)).toBe('reject');
  expect(classify(404)).toBe('reject');
  expect(backoffMs(1)).toBe(15_000);
  expect(backoffMs(3)).toBe(60_000);
  expect(backoffMs(50)).toBe(30 * 60_000);
});

test('items go out in order and leave the queue', async () => {
  const sent: string[] = [];
  const done: string[][] = [];
  const box = new Outbox(new MemoryStore(), async (o) => (sent.push(o.label), { status: 201 }), Date.now, (ops) => done.push(ops.map((o) => o.label)));
  box.enqueue(op('a'));
  box.enqueue(op('b'));
  expect(box.items()).toHaveLength(2);
  await expect(box.flush()).resolves.toEqual({ sent: 2, failed: 0, waiting: 0 });
  expect(sent).toEqual(['a', 'b']);
  expect(done).toEqual([['a', 'b']]); // one notice per flush, not per item
  expect(box.items()).toHaveLength(0);
});

test('offline holds the queue in order and retries after the backoff', async () => {
  let online = false;
  let t = 1_000;
  const sent: string[] = [];
  const box = new Outbox(
    new MemoryStore(),
    async (o) => {
      if (!online) throw new TypeError('Network request failed');
      sent.push(o.label);
      return { status: 201 };
    },
    () => t,
  );
  box.enqueue(op('a'));
  box.enqueue(op('b'));
  await expect(box.flush()).resolves.toEqual({ sent: 0, failed: 0, waiting: 2 });
  expect(box.items()[0]).toMatchObject({ attempts: 1, lastError: NO_CONNECTION, nextAttemptAt: 16_000 });
  expect(box.items()[1].attempts).toBe(0); // b was never tried before a

  online = true;
  await box.flush(); // a is still backing off
  expect(sent).toEqual([]);
  t = 16_000;
  await box.flush();
  expect(sent).toEqual(['a', 'b']);
});

test('a forced flush ignores the backoff; a normal one still waits', async () => {
  let online = false;
  const t = 1_000;
  const sent: string[] = [];
  const box = new Outbox(
    new MemoryStore(),
    async (o) => {
      if (!online) throw new TypeError('Network request failed');
      sent.push(o.label);
      return { status: 201 };
    },
    () => t,
  );
  box.enqueue(op('a'));
  box.enqueue(op('b'));
  await box.flush(); // offline: a backs off for 15 s
  await box.flush({ force: true }); // still offline: tried again, backs off further
  expect(box.items()[0]).toMatchObject({ attempts: 2, nextAttemptAt: 1_000 + backoffMs(2) });

  online = true;
  await expect(box.flush()).resolves.toEqual({ sent: 0, failed: 0, waiting: 2 });
  expect(sent).toEqual([]);
  await expect(box.flush({ force: true })).resolves.toEqual({ sent: 2, failed: 0, waiting: 0 });
  expect(sent).toEqual(['a', 'b']); // still in order
});

test('a forced flush never overlaps a run in progress', async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  let online = false;
  let calls = 0;
  const t = 1_000;
  const sent: string[] = [];
  const box = new Outbox(
    new MemoryStore(),
    async (o) => {
      calls++;
      const up = online && calls > 1; // the first send is the one that fails
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      if (!up) throw new TypeError('Network request failed');
      sent.push(o.label);
      return { status: 201 };
    },
    () => t,
  );
  box.enqueue(op('a'));
  // A normal run is sending a and will fail; a forced one asked for meanwhile
  // (the reconnect) waits for it, then sends despite the backoff it set.
  const normal = box.flush();
  online = true;
  const forced = box.flush({ force: true });
  expect(box.flush({ force: true })).toBe(forced); // one queued forced run, not two
  await expect(normal).resolves.toEqual({ sent: 0, failed: 0, waiting: 1 });
  await expect(forced).resolves.toEqual({ sent: 1, failed: 0, waiting: 0 });
  expect(sent).toEqual(['a']);
  expect(maxInFlight).toBe(1);

  // A normal flush during a forced run joins it.
  online = false;
  box.enqueue(op('b'));
  await box.flush(); // b backs off
  online = true;
  const f = box.flush({ force: true });
  expect(box.flush()).toBe(f);
  await f;
  expect(sent).toEqual(['a', 'b']);
  expect(maxInFlight).toBe(1);
});

test('a rejected item stops, the rest still go, and it can be retried or discarded', async () => {
  let reject = true;
  const box = new Outbox(new MemoryStore(), async (o) =>
    o.label === 'bad' && reject ? { status: 400, error: 'tmdb_id must be a TMDB numeric id' } : { status: 201 },
  );
  box.enqueue(op('bad'));
  const good = box.enqueue(op('good'));
  await expect(box.flush()).resolves.toEqual({ sent: 1, failed: 1, waiting: 0 });
  const [failed] = box.items();
  expect(failed).toMatchObject({ label: 'bad', status: 'failed', lastError: 'tmdb_id must be a TMDB numeric id' });
  expect(box.items().some((i) => i.id === good)).toBe(false);

  reject = false;
  await box.retry(failed.id);
  expect(box.items()).toHaveLength(0);

  box.enqueue(op('bad'));
  reject = true;
  await box.flush();
  box.discard(box.items()[0].id);
  expect(box.items()).toHaveLength(0);
});

test('concurrent flushes share one run, and listeners hear changes', async () => {
  let calls = 0;
  const box = new Outbox(new MemoryStore(), async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 5));
    return { status: 201 };
  });
  const heard = jest.fn();
  box.subscribe(heard);
  box.enqueue(op('a'));
  await Promise.all([box.flush(), box.flush()]);
  expect(calls).toBe(1);
  expect(heard).toHaveBeenCalled();
  box.enqueue(op('b'));
  box.clear();
  expect(box.items()).toHaveLength(0);
});

test('a flush that sends nothing tells no one; a failed send is not reported as sent', async () => {
  let status = 500;
  const onSent = jest.fn();
  const box = new Outbox(new MemoryStore(), async () => ({ status }), Date.now, onSent);
  box.enqueue(op('a'));
  await box.flush();
  expect(onSent).not.toHaveBeenCalled();
  status = 201;
  box.enqueue(op('b'));
  await box.flush({ force: true });
  expect(onSent).toHaveBeenCalledTimes(1);
  expect(onSent.mock.calls[0][0].map((o: OutboxOp) => o.label)).toEqual(['a', 'b']);
});

describe('wake-up timer', () => {
  beforeEach(() => jest.useFakeTimers({ now: 1_000 }));
  afterEach(() => jest.useRealTimers());

  // An outbox whose wake-up flushes, like the app's.
  function setup() {
    let online = false;
    const sent: string[] = [];
    const wakes = jest.fn();
    const box: Outbox = new Outbox(
      new MemoryStore(),
      async (o) => {
        if (!online) throw new TypeError('Network request failed');
        sent.push(o.label);
        return { status: 201 };
      },
      Date.now,
      () => {},
      () => {
        wakes();
        void box.flush();
      },
    );
    return { box, sent, wakes, goOnline: () => (online = true) };
  }

  test('a backed-off item is retried when its backoff ends, with no other event', async () => {
    const { box, sent, wakes, goOnline } = setup();
    box.enqueue(op('a'));
    box.enqueue(op('b'));
    await box.flush(); // offline: a backs off 15 s
    goOnline();
    await jest.advanceTimersByTimeAsync(14_999);
    expect(wakes).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(wakes).toHaveBeenCalledTimes(1);
    expect(sent).toEqual(['a', 'b']);
    expect(box.items()).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0); // empty queue: no timer left
  });

  test('each failure re-arms one timer for the new backoff', async () => {
    const { box, wakes } = setup();
    box.enqueue(op('a'));
    await box.flush();
    expect(jest.getTimerCount()).toBe(1);
    await jest.advanceTimersByTimeAsync(15_000); // still offline: attempt 2, 30 s
    expect(wakes).toHaveBeenCalledTimes(1);
    expect(box.items()[0].attempts).toBe(2);
    expect(jest.getTimerCount()).toBe(1);
    await jest.advanceTimersByTimeAsync(29_999);
    expect(wakes).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(wakes).toHaveBeenCalledTimes(2);
  });

  test('a forced flush still sends at once and leaves no stale timer', async () => {
    const { box, sent, wakes, goOnline } = setup();
    box.enqueue(op('a'));
    await box.flush();
    goOnline();
    await box.flush({ force: true });
    expect(sent).toEqual(['a']);
    expect(jest.getTimerCount()).toBe(0);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(wakes).not.toHaveBeenCalled();
  });

  test('cancelWake and clear stop the timer; the next flush sets it again', async () => {
    const { box, wakes } = setup();
    box.enqueue(op('a'));
    await box.flush();
    box.cancelWake(); // sign-out, or the sync hook unmounting
    await jest.advanceTimersByTimeAsync(60_000);
    expect(wakes).not.toHaveBeenCalled();

    await box.flush({ force: true });
    expect(jest.getTimerCount()).toBe(1);
    box.clear();
    expect(jest.getTimerCount()).toBe(0);
  });

  test('cancelWake during a run (a 401 signing out) keeps the timer off when the run ends', async () => {
    let release = () => {};
    const wakes = jest.fn();
    const box: Outbox = new Outbox(
      new MemoryStore(),
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 401 });
        }),
      Date.now,
      () => {},
      wakes,
    );
    box.enqueue(op('a'));
    const run = box.flush();
    box.cancelWake(); // onUnauthorized → signOutLocally, while the send is out
    release();
    await run;
    expect(jest.getTimerCount()).toBe(0);
    await jest.advanceTimersByTimeAsync(60 * 60_000);
    expect(wakes).not.toHaveBeenCalled();

    // The next flush (after signing in again) arms it as usual.
    const next = box.flush({ force: true });
    release();
    await next;
    expect(jest.getTimerCount()).toBe(1);
  });

  // An outbox whose sends wait for release(); offline answers a network error.
  function held() {
    const pending: (() => void)[] = [];
    let online = false;
    const sent: string[] = [];
    const wakes = jest.fn();
    const box: Outbox = new Outbox(
      new MemoryStore(),
      (o) =>
        new Promise((resolve, reject) => {
          pending.push(() => {
            if (!online) return reject(new TypeError('Network request failed'));
            sent.push(o.label);
            resolve({ status: 201 });
          });
        }),
      Date.now,
      () => {},
      wakes,
    );
    const release = async () => {
      while (pending.length) pending.shift()!();
      await Promise.resolve();
    };
    return { box, sent, wakes, release, goOnline: () => (online = true) };
  }

  test('a forced flush queued before a sign-out does nothing once the run ends', async () => {
    const { box, sent, release, goOnline } = held();
    box.enqueue(op('a'));
    const run = box.flush();
    const forced = box.flush({ force: true }); // queued behind the run
    box.cancelWake(); // signed out while both wait
    await release(); // offline: a backs off
    await run;
    goOnline(); // a forced run would now send a at once
    await release();
    await forced;
    expect(sent).toEqual([]); // the queued forced run was the old session's
    expect(jest.getTimerCount()).toBe(0);
  });

  test('a sign-in during a run the old session left settling queues its own forced run, which arms the timer', async () => {
    for (const firstForced of [false, true]) {
      const { box, release } = held();
      box.enqueue(op('a'));
      const old = box.flush({ force: firstForced });
      if (!firstForced) void box.flush({ force: true }); // the old session's queued forced run
      box.cancelWake(); // 401 → signed out while the send is out
      const fresh = box.flush({ force: true }); // signed in again
      await release(); // old run: offline, backs off
      await old;
      await release(); // the new session's run: still offline
      await fresh;
      expect(box.items()[0].attempts).toBe(2);
      expect(jest.getTimerCount()).toBe(1); // armed for the new session
      box.clear();
    }
  });

  test('without onWake no timer is set', async () => {
    const box = new Outbox(new MemoryStore(), async () => ({ status: 503 }));
    box.enqueue(op('a'));
    await box.flush();
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('watchlistShown', () => {
  const item = (on: boolean, status: 'pending' | 'failed' = 'pending') =>
    ({ id: 1, kind: 'watchlist', status, meta: { kind: 'movie', id: '9', on } }) as unknown as OutboxItem;

  it('uses the server value when nothing is queued for the title', () => {
    expect(watchlistShown([], 'movie', '9', true)).toBe(true);
    expect(watchlistShown([item(false)], 'tv', '9', true)).toBe(true); // another kind
  });

  it('uses the latest queued change over the server value', () => {
    expect(watchlistShown([item(true)], 'movie', '9', false)).toBe(true);
    expect(watchlistShown([item(true), item(false)], 'movie', '9', true)).toBe(false);
  });

  it('ignores failed items', () => {
    expect(watchlistShown([item(true, 'failed')], 'movie', '9', false)).toBe(false);
  });
});
