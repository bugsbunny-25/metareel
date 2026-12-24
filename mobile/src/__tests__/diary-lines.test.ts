import { diaryLines } from '@/data/diary-lines';
import type { OutboxItem } from '@/offline/outbox';

const saved = (id: number, ended_at: string, client_key?: string) => ({ id, client_key, title: `T${id}`, ended_at, watched_on: ended_at.slice(0, 10) });
const queued = (client_key: string, ended_at: string, patch: Partial<OutboxItem> = {}): OutboxItem => ({
  id: 1,
  kind: 'watch',
  method: 'POST',
  path: '/api/v1/me/watches',
  body: { client_key, ended_at, tz: 'UTC', rating: 8, liked: false },
  label: 'Heat',
  meta: { title: 'Heat', tmdb_kind: 'movie', tmdb_id: '949' },
  createdAt: 0,
  attempts: 0,
  nextAttemptAt: 0,
  lastError: null,
  status: 'pending',
  ...patch,
});
const keys = (lines: ReturnType<typeof diaryLines>) => lines.map((l) => l.key);

describe('diaryLines', () => {
  const diary = [saved(3, '2026-12-20T20:00:00Z', 'k3'), saved(2, '2026-12-05T20:00:00Z'), saved(1, '2026-11-30T20:00:00Z')];

  it('puts a waiting log where it belongs, by its own time', () => {
    const lines = diaryLines(diary, [queued('new', '2026-12-10T20:00:00Z')]);
    expect(keys(lines)).toEqual(['month 2026-12', 'k3', 'new', '2', 'month 2026-11', '1']);
    expect(lines[2]).toMatchObject({ waiting: true, watch: { title: 'Heat', rating: 8, watched_on: '2026-12-10' } });
  });

  it('puts a deleted watch on its way back where it was in its day', () => {
    const day = [saved(9, '2026-12-10T10:00:00Z'), saved(5, '2026-12-10T22:00:00Z')];
    const back = queued('new', '2026-12-10T20:00:00Z');
    expect(keys(diaryLines(day, [{ ...back, body: { ...(back.body as object), restore_id: 7 } }]))).toEqual(['month 2026-12', '9', 'new', '5']);
  });

  it('files a film that ran past midnight under the day it started, like the server', () => {
    const late = queued('late', '2026-12-10T00:30:00Z');
    const day = (i: OutboxItem) => diaryLines(diary, [i]).flatMap((l) => (l.type === 'row' && l.waiting ? [l.watch.watched_on] : []));
    expect(day({ ...late, meta: { ...late.meta, runtime: 120 } })).toEqual(['2026-12-09']);
    expect(day({ ...late, body: { ...(late.body as object), started_at: '2026-12-09T23:00:00Z' } })).toEqual(['2026-12-09']);
    expect(day({ ...late, meta: { ...late.meta, runtime: 120 }, body: { ...(late.body as object), time_precision: 'day' } })).toEqual(['2026-12-10']);
    expect(day(late)).toEqual(['2026-12-10']);
  });

  it('keeps its key when it is saved, also while it is still in the queue', () => {
    const log = queued('new', '2026-12-10T20:00:00Z');
    const before = keys(diaryLines(diary, [log]));
    const after = [diary[0], saved(4, '2026-12-10T20:00:00Z', 'new'), ...diary.slice(1)];
    expect(keys(diaryLines(after, [log]))).toEqual(before);
    expect(keys(diaryLines(after, []))).toEqual(before);
    expect(diaryLines(after, [log]).some((l) => l.type === 'row' && l.waiting)).toBe(false);
  });

  it('opens a month of its own, and shows on an empty diary', () => {
    expect(keys(diaryLines([], [queued('new', '2026-12-10T20:00:00Z')]))).toEqual(['month 2026-12', 'new']);
    expect(keys(diaryLines(diary, [queued('new', '2027-01-01T10:00:00Z')])).slice(0, 3)).toEqual(['month 2027-01', 'new', 'month 2026-12']);
  });

  it('leaves out refused logs and other writes', () => {
    expect(keys(diaryLines(diary, [queued('x', '2026-12-10T20:00:00Z', { status: 'failed' }), queued('y', '2026-12-10T20:00:00Z', { kind: 'episodes' })]))).toEqual(keys(diaryLines(diary, [])));
  });
});
