import { relogInput } from '@/log/relog';
import { MemoryStore, Outbox, type OutboxOp } from '@/offline/outbox';
import { putBack, readReply, Undo, unlist, unwatch } from '@/offline/undo';

const show = { kind: 'tv' as const, id: '5', title: 'Show' };
const tick: OutboxOp = { kind: 'episodes', method: 'POST', path: '/tick', label: 'Show S01 E02', meta: { show: '5' } };

/** An outbox and its Undo, wired as offline/index.ts does. */
function setup() {
  const sent: string[] = [];
  let answer: () => Promise<{ status: number; reply?: unknown }> = async () => ({ status: 200, reply: { watch_ids: [11], previous_state: { status: 'watching' } } });
  const undo = new Undo();
  const box: Outbox = new Outbox(new MemoryStore(), async (op) => {
    sent.push(`${op.method} ${op.path}`);
    try {
      const r = await answer();
      if (r.status < 300) undo.sent(op.id, readReply(r.reply));
      else undo.notSent(op.id, r.status === 400);
      return { status: r.status };
    } catch (e) {
      undo.notSent(op.id, false);
      throw e;
    }
  });
  undo.connect({ sending: box.sending, discard: (id) => box.discard(id), enqueue: (op) => box.enqueue(op) });
  const act = () => undo.offer('Show S01 E02 watched', box.enqueue(tick), unwatch(show, tick.label));
  return { sent, undo, box, act, answers: (a: typeof answer) => (answer = a) };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('a change still in the queue is taken out of it, and nothing is sent', async () => {
  const { undo, box, act, sent } = setup();
  act();
  expect(undo.line()?.text).toBe('Show S01 E02 watched');
  undo.press();
  expect(undo.line()).toBeNull();
  expect(box.items()).toEqual([]);
  await box.flush();
  expect(sent).toEqual([]);
});

test('one that was sent: only the watches it stored are deleted, then the status goes back', async () => {
  const { undo, box, act, sent } = setup();
  act();
  await box.flush();
  undo.press();
  await box.flush();
  expect(sent).toEqual(['POST /tick', 'DELETE /api/v1/me/watches/11', 'PUT /api/v1/me/titles/tv/5']);
});

test('pressed while it is on its way: taken back once the answer says what it stored', async () => {
  const { undo, box, act, sent, answers } = setup();
  let reply!: (r: { status: number; reply?: unknown }) => void;
  answers(() => new Promise((r) => (reply = r)));
  act();
  const run = box.flush();
  undo.press();
  expect(box.items()).toHaveLength(1);
  answers(async () => ({ status: 204 }));
  reply({ status: 200, reply: { watch_ids: [12], previous_state: { status: 'watchlist', watchlist_position: 3 } } });
  await run;
  await box.flush();
  expect(sent).toEqual(['POST /tick', 'DELETE /api/v1/me/watches/12', 'PUT /api/v1/me/watchlist/tv/5']);
});

test('pressed while it is on its way and the connection drops: it is dropped too', async () => {
  const { undo, box, act, answers } = setup();
  let fail!: (e: Error) => void;
  answers(() => new Promise((_, r) => (fail = r)));
  act();
  const run = box.flush();
  undo.press();
  fail(new TypeError('Network request failed'));
  await run;
  expect(box.items()).toEqual([]);
});

test('a refused change stops offering Undo; a waiting one goes on', async () => {
  const { undo, box, act, answers } = setup();
  answers(async () => ({ status: 503 }));
  act();
  await box.flush();
  expect(undo.line()).not.toBeNull();
  answers(async () => ({ status: 400 }));
  await box.flush({ force: true });
  expect(undo.line()).toBeNull();
});

test('a newer change replaces the offer, and a stale timer does not take the new one away', () => {
  const { undo } = setup();
  undo.offer('one', null, () => []);
  const old = undo.line()!.id;
  undo.offer('two', null, () => []);
  undo.dismiss(old);
  expect(undo.line()?.text).toBe('two');
  undo.clear();
  expect(undo.line()).toBeNull();
});

test('a status the watch did not move is left alone', () => {
  const back = unwatch({ kind: 'movie', id: '7' }, 'Heat');
  expect(back({ ids: [1], before: { status: 'completed' } })).toHaveLength(1);
  expect(back({ ids: [1], before: { status: '' } })).toHaveLength(1);
  expect(back(null)).toEqual([]);
});

test('watchlist changes', () => {
  expect(unlist(show, false, { status: 'watchlist', watchlist_position: 4 })).toMatchObject({ method: 'PUT', path: '/api/v1/me/watchlist/tv/5', body: { watchlist_position: 4 }, meta: { on: true } });
  expect(unlist(show, true, null)).toMatchObject({ path: '/api/v1/me/titles/tv/5', body: { status: '' }, meta: { on: false } });
  expect(unlist(show, true, { status: 'on_hold' })).toMatchObject({ body: { status: 'on_hold' } });
  expect(unlist(show, true, undefined)).toMatchObject({ method: 'DELETE', path: '/api/v1/me/watchlist/tv/5' });
  expect(putBack(show, { status: 'watchlist' }).body).toEqual({});
});

test('a deleted watch is logged again as it was', () => {
  const input = relogInput(
    {
      id: 9, tmdb_kind: 'movie', tmdb_id: '7', ended_at: '2026-07-01 20:00:00', time_precision: 'minute', tz: 'Europe/London', liked: false, rating: 8, tags: ['x'],
      formats: [{ slug: 'imax', label: 'IMAX' }], content_aspect_ratio: 1.9, content_aspect_ratio_text: '1.90:1', screen_aspect_ratio: 1.43, watched_on: '2026-07-01', title: 'Heat',
    } as unknown as Parameters<typeof relogInput>[0],
    'new-key',
  );
  expect(input).toMatchObject({ client_key: 'new-key', restore_id: 9, ended_at: '2026-07-01T20:00:00.000Z', rating: 8, formats: ['imax'], content_aspect_ratio: '1.90:1', screen_aspect_ratio: '1.43' });
  expect(input).not.toHaveProperty('title');
  expect(input).not.toHaveProperty('watched_on');
});

test('an answer to a question is undone together with what it was about', () => {
  // Uses its own queue: nothing here has been sent.
  const enqueue = jest.fn();
  const u = new Undo();
  u.connect({ sending: () => null, discard: jest.fn(), enqueue });
  const op = (label: string) => () => [{ label }] as never;
  const passed = jest.fn();
  u.ask('Ticked E04', null, op('first'), { label: 'Tick E01–E03', passed, run: () => u.also('Ticked E01–E04', null, op('also')) });
  expect(u.line()).toMatchObject({ action: 'Tick E01–E03' });
  u.press();
  expect(passed).not.toHaveBeenCalled();
  expect(u.line()?.text).toBe('Ticked E01–E04');
  u.press();
  expect(enqueue.mock.calls.map(([o]) => o.label)).toEqual(['also', 'first']);
  u.ask('Ticked E05', null, op('x'), { label: 'Tick more', passed, run: jest.fn() });
  u.dismiss();
  expect(passed).toHaveBeenCalledTimes(1);
  u.clear();
});
