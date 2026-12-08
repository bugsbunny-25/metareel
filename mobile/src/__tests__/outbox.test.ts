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
  const done: string[] = [];
  const box = new Outbox(new MemoryStore(), async (o) => (sent.push(o.label), { status: 201 }), Date.now, (o) => done.push(o.label));
  box.enqueue(op('a'));
  box.enqueue(op('b'));
  expect(box.items()).toHaveLength(2);
  await expect(box.flush()).resolves.toEqual({ sent: 2, failed: 0, waiting: 0 });
  expect(sent).toEqual(['a', 'b']);
  expect(done).toEqual(['a', 'b']);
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
