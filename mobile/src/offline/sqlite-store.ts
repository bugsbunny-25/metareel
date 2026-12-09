import * as SQLite from 'expo-sqlite';

import type { OutboxItem, OutboxStore } from './outbox';

/** The outbox in its own SQLite database, so it survives app kills and restarts. */
export class SQLiteStore implements OutboxStore {
  private db = SQLite.openDatabaseSync('metareel-outbox.db');

  constructor() {
    this.db.execSync(`CREATE TABLE IF NOT EXISTS outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item TEXT NOT NULL
    )`);
  }

  insert(item: Omit<OutboxItem, 'id'>): number {
    const r = this.db.runSync('INSERT INTO outbox (item) VALUES (?)', JSON.stringify(item));
    return Number(r.lastInsertRowId);
  }

  all(): OutboxItem[] {
    const rows = this.db.getAllSync<{ id: number; item: string }>('SELECT id, item FROM outbox ORDER BY id');
    const items: OutboxItem[] = [];
    for (const r of rows) {
      const item = parseItem(r.item);
      if (item) {
        items.push({ ...item, id: r.id });
        continue;
      }
      // This runs at startup (the outbox is created at module load): one
      // unreadable row must not crash-loop the app. Drop it and say so.
      console.warn(`outbox: dropped unreadable row ${r.id}`);
      this.remove(r.id);
    }
    return items;
  }

  update(id: number, patch: Partial<Omit<OutboxItem, 'id'>>): void {
    const row = this.db.getFirstSync<{ item: string }>('SELECT item FROM outbox WHERE id = ?', id);
    const item = row && parseItem(row.item);
    if (!item) return;
    this.db.runSync('UPDATE outbox SET item = ? WHERE id = ?', JSON.stringify({ ...item, ...patch }), id);
  }

  remove(id: number): void {
    this.db.runSync('DELETE FROM outbox WHERE id = ?', id);
  }

  clear(): void {
    this.db.runSync('DELETE FROM outbox');
  }
}

const METHODS: unknown[] = ['POST', 'PUT', 'DELETE'];
const STATUSES: unknown[] = ['pending', 'failed'];

/**
 * A stored item, or null when the row isn't one (corrupt or truncated JSON,
 * or fields the outbox can't send or schedule: a bad method or status, or
 * attempts / nextAttemptAt that aren't numbers).
 */
export function parseItem(raw: string): Omit<OutboxItem, 'id'> | null {
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== 'object') return null;
    const o = v as Record<string, unknown>;
    if (typeof o.path !== 'string' || !METHODS.includes(o.method) || !STATUSES.includes(o.status)) return null;
    if (!Number.isFinite(o.attempts) || !Number.isFinite(o.nextAttemptAt)) return null;
    return v as Omit<OutboxItem, 'id'>;
  } catch {
    return null;
  }
}
