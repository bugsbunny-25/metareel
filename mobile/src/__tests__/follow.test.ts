import { followRelease, type FollowRules, followStep, type FollowState, startFollow } from '@/lib/follow';
import { focusOrder } from '@/lib/row-focus';
import type { OutboxItem } from '@/offline';

type Row = { id: string; ep: number | null };
const RULES: FollowRules<Row> = {
  key: (r) => r.id,
  writeKey: (i) => (i.meta?.id as string) ?? null,
  stays: (r) => r.ep != null,
  same: (a, b) => a.ep === b.ep,
  hold: 280,
  done: 650,
};
const item = (id: string, patch: Partial<OutboxItem> = {}): OutboxItem => ({ id: 1, kind: 'episodes', method: 'POST', path: '/x', label: id, createdAt: 100, attempts: 0, nextAttemptAt: 0, lastError: null, status: 'pending', meta: { id }, ...patch });
const row = (id: string, ep: number | null): Row => ({ id, ep });
const start = (rows: Row[]) => startFollow(rows);
const text = (s: FollowState<Row>) => s.shown.map((r) => `${r.id}${r.ep}`).join(' ');

describe('followStep', () => {
  const before = [row('a', 1), row('b', 1), row('c', 1)];

  it('holds a ticked row until its tick has been seen; other rows never wait', () => {
    let s = followStep(start(before), RULES, before, [item('a')]);
    expect(text(s)).toBe('a1 b1 c1');
    // The refetch lands while the write is still queued, then the write leaves.
    const rows = [row('b', 2), row('a', 2), row('c', 1)];
    s = followStep(s, RULES, rows, [item('a')]);
    s = followStep(s, RULES, rows, []);
    expect(text(s)).toBe('a1 b2 c1');
    expect(s.holds.get('a')).toMatchObject({ phase: 'saved', since: 100, leaves: false });
    s = followRelease(s, RULES, 'a', 'saved', 400);
    expect(text(s)).toBe('b2 a2 c1');
    expect(s.holds.size).toBe(0);
  });

  it('says a finished row is done before it leaves', () => {
    let s = followStep(start(before), RULES, before, [item('b')]);
    s = followStep(s, RULES, [row('a', 1), row('c', 1)], []);
    expect(s.holds.get('b')).toMatchObject({ phase: 'saved', leaves: true });
    s = followRelease(s, RULES, 'b', 'saved', 400);
    expect(s.holds.get('b')).toMatchObject({ phase: 'done', since: 400 });
    expect(text(s)).toBe('a1 b1 c1');
    s = followRelease(s, RULES, 'b', 'done', 1050);
    expect(text(s)).toBe('a1 c1');
  });

  it('follows two rows at once, each on its own', () => {
    let s = followStep(start(before), RULES, before, [item('a'), item('b', { id: 2, createdAt: 150 })]);
    s = followStep(s, RULES, [row('a', 2), row('b', 1), row('c', 1)], [item('b', { id: 2, createdAt: 150 })]);
    s = followStep(s, RULES, [row('a', 2), row('b', 2), row('c', 1)], []);
    s = followRelease(s, RULES, 'a', 'saved', 380);
    expect(text(s)).toBe('a2 b1 c1');
  });

  it("doesn't hold a row the server refused, nor one that changed without a tick", () => {
    let s = followStep(start(before), RULES, before, [item('a')]);
    s = followStep(s, RULES, before, [item('a', { status: 'failed' })]);
    s = followStep(s, RULES, [row('a', 2), row('c', 1)], []);
    expect(s.holds.size).toBe(0);
    expect(text(s)).toBe('a2 c1');
  });

  it('follows one write once, even when it stays queued after its result is in', () => {
    let s = followStep(start(before), RULES, before, [item('a')]);
    s = followStep(s, RULES, [row('a', 2)], [item('a')]);
    s = followRelease(s, RULES, 'a', 'saved', 400);
    s = followStep(s, RULES, [row('a', 2)], [item('a')]);
    s = followStep(s, RULES, [], []);
    expect(s.holds.size).toBe(0);
  });

  it('is the same state when nothing changed, whatever the array', () => {
    const items = [item('a')];
    const s = followStep(start(before), RULES, before, items);
    expect(followStep(s, RULES, [...before], items)).toBe(s);
  });
});

it('focus goes to the row after the one that left, else the one before', () => {
  expect(focusOrder(['a', 'b', 'c', 'd'], 'b')).toEqual(['c', 'd', 'a']);
  expect(focusOrder(['a', 'b'], 'b')).toEqual(['a']);
  expect(focusOrder(['a'], 'x')).toEqual([]);
});
