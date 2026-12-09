import { Outbox } from '@/offline/outbox';
import { parseItem, SQLiteStore } from '@/offline/sqlite-store';

// The outbox's SQLite store reads every row when the app starts (the outbox
// is created at module load): a corrupt row must be dropped, not crash it.
const mockRows: { id: number; item: string }[] = [];
jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => ({
    execSync: () => {},
    getAllSync: () => mockRows.map((r) => ({ ...r })),
    getFirstSync: (_sql: string, id: number) => mockRows.find((r) => r.id === id) ?? null,
    runSync: (sql: string, ...args: unknown[]) => {
      if (sql.startsWith('DELETE FROM outbox WHERE')) {
        const i = mockRows.findIndex((r) => r.id === args[0]);
        if (i >= 0) mockRows.splice(i, 1);
      } else if (sql.startsWith('UPDATE')) {
        const row = mockRows.find((r) => r.id === args[1]);
        if (row) row.item = args[0] as string;
      }
      return { lastInsertRowId: 0, changes: 1 };
    },
  }),
}));

const good = (label: string) =>
  JSON.stringify({ kind: 'watch', method: 'POST', path: '/api/v1/me/watches', label, createdAt: 1, attempts: 0, nextAttemptAt: 0, lastError: null, status: 'pending' });

beforeEach(() => {
  mockRows.length = 0;
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

test('corrupt rows are dropped and logged; the rest load', () => {
  mockRows.push({ id: 1, item: good('a') }, { id: 2, item: '{"kind":"watch",' }, { id: 3, item: 'null' }, { id: 4, item: good('b') });
  const box = new Outbox(new SQLiteStore(), async () => ({ status: 201 }));
  expect(box.items().map((i) => [i.id, i.label])).toEqual([
    [1, 'a'],
    [4, 'b'],
  ]);
  expect(mockRows.map((r) => r.id)).toEqual([1, 4]);
  expect(console.warn).toHaveBeenCalledTimes(2);
  expect(String(jest.mocked(console.warn).mock.calls[0][0])).toContain('row 2');
});

test('update leaves a corrupt row alone instead of throwing', () => {
  mockRows.push({ id: 7, item: '{oops' });
  expect(() => new SQLiteStore().update(7, { attempts: 1 })).not.toThrow();
  mockRows.splice(0, 1, { id: 7, item: good('a') });
  new SQLiteStore().update(7, { attempts: 2 });
  expect(JSON.parse(mockRows[0].item)).toMatchObject({ label: 'a', attempts: 2 });
});

test('parseItem', () => {
  expect(parseItem(good('a'))).toMatchObject({ label: 'a' });
  expect(parseItem('')).toBeNull();
  expect(parseItem('42')).toBeNull();
  expect(parseItem('{"label":"no path"}')).toBeNull();
  const item = JSON.parse(good('a')) as Record<string, unknown>;
  expect(parseItem(JSON.stringify({ ...item, method: 'GET' }))).toBeNull();
  expect(parseItem(JSON.stringify({ ...item, status: 'sent' }))).toBeNull();
  expect(parseItem(JSON.stringify({ ...item, attempts: '1' }))).toBeNull();
  expect(parseItem(JSON.stringify({ ...item, nextAttemptAt: null }))).toBeNull();
});
