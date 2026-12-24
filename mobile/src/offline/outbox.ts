/**
 * The offline outbox (mobile/README.md, "Decisions"). Writes that are
 * safe to repeat are queued here and sent in order: a watch log carries a
 * client_key the server dedupes on, marking episodes skips ones already
 * watched, and adding to or removing from the watchlist or a list is an
 * idempotent PUT/DELETE. Network
 * errors, 401, 408, 429 and 5xx are retried with backoff and hold back the rest
 * of the queue (order matters: you log a film, then rate the next); any
 * other 4xx stops that item and shows it as "couldn't sync".
 *
 * The queue logic is separate from its storage (SQLite in the app, memory
 * in tests).
 */

/** undo: takes back something the server already has (see undo.ts). */
export type OutboxKind = 'watch' | 'episodes' | 'watchlist' | 'list' | 'undo';

export type OutboxOp = {
  kind: OutboxKind;
  method: 'POST' | 'PUT' | 'DELETE';
  path: string;
  body?: unknown;
  /** What the user sees: "Dune: Part Two", "Severance S2 E3". */
  label: string;
  /** Display data for pending rows (poster, title, ended_at…). */
  meta?: Record<string, unknown>;
};

export type OutboxItem = OutboxOp & {
  id: number;
  createdAt: number;
  attempts: number;
  nextAttemptAt: number;
  lastError: string | null;
  status: 'pending' | 'failed';
};

export interface OutboxStore {
  insert(item: Omit<OutboxItem, 'id'>): number;
  all(): OutboxItem[];
  update(id: number, patch: Partial<Omit<OutboxItem, 'id'>>): void;
  remove(id: number): void;
  clear(): void;
}

/** What sending one item produced: an HTTP status, or a thrown network error. */
export type Send = (item: OutboxItem) => Promise<{ status: number; error?: string }>;

export type Outcome = 'done' | 'retry' | 'reject';

export const NO_CONNECTION = 'No connection; it is sent when you are back online.';

export function classify(status: number): Outcome {
  if (status >= 200 && status < 300) return 'done';
  // 401: the session ended; keep the item for after the next sign-in.
  if (status === 401 || status === 408 || status === 429 || status >= 500 || status === 0) return 'retry';
  return 'reject';
}

/** 15 s, 30 s, 1 min … capped at 30 min. */
export function backoffMs(attempts: number): number {
  return Math.min(15_000 * 2 ** Math.max(0, attempts - 1), 30 * 60_000);
}

export class Outbox {
  private listeners = new Set<() => void>();
  private snapshot: OutboxItem[];
  private running: Promise<FlushResult> | null = null;
  private runningForced = false;
  /** The wakeGen the current run started in (it re-arms the timer only if unchanged). */
  private runningGen = 0;
  /** A forced flush waiting for the current (normal) run to end, and the wakeGen it was asked for in. */
  private forceNext: Promise<FlushResult> | null = null;
  private forceNextGen = 0;
  private wakeTimer: ReturnType<typeof setTimeout> | null = null;
  /** Bumped by cancelWake, so a run already under way doesn't re-arm the timer when it ends. */
  private wakeGen = 0;
  /** The item on its way to the server, if one is. */
  private sendingId: number | null = null;

  /**
   * `onSent` hears, once per run, the items that reached the server (so the
   * app refreshes its screens once, not once per item). `onWake`, when
   * given, is called when the item at the head of the queue is due again
   * after its backoff, so a retry doesn't wait for the next launch,
   * foreground or network change; it should flush.
   */
  constructor(
    private store: OutboxStore,
    private send: Send,
    private now: () => number = Date.now,
    private onSent: (ops: OutboxOp[]) => void = () => {},
    private onWake?: () => void,
  ) {
    this.snapshot = store.all();
  }

  items = (): OutboxItem[] => this.snapshot;
  sending = (): number | null => this.sendingId;

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  private changed() {
    this.snapshot = this.store.all();
    this.listeners.forEach((l) => l());
  }

  enqueue(op: OutboxOp): number {
    const id = this.store.insert({
      ...op,
      createdAt: this.now(),
      attempts: 0,
      nextAttemptAt: 0,
      lastError: null,
      status: 'pending',
    });
    this.changed();
    return id;
  }

  /**
   * Sends what is due, in order. Concurrent calls share one run.
   *
   * `force` sends now, ignoring each item's backoff: for when the user asks
   * (tapping "waiting to sync") or the network comes back, either of which
   * makes an earlier failure stale. Runs never overlap: a forced flush asked
   * for during a normal run starts once that run ends, unless cancelWake
   * (sign-out) runs first: it belonged to the old session. A forced flush
   * asked for after that (the next sign-in) queues its own.
   */
  flush({ force = false }: { force?: boolean } = {}): Promise<FlushResult> {
    if (this.running) {
      if (!force || (this.runningForced && this.runningGen === this.wakeGen)) return this.running;
      if (!this.forceNext || this.forceNextGen !== this.wakeGen) {
        const gen = this.wakeGen;
        const next = (): Promise<FlushResult> => {
          if (this.forceNext === queued) this.forceNext = null;
          if (this.wakeGen !== gen) {
            return Promise.resolve({ sent: 0, failed: 0, waiting: this.pendingCount() });
          }
          return this.flush({ force: true });
        };
        const queued: Promise<FlushResult> = this.running.then(next, next);
        this.forceNext = queued;
        this.forceNextGen = gen;
      }
      return this.forceNext;
    }
    this.runningForced = force;
    this.clearWakeTimer();
    const gen = this.wakeGen;
    this.runningGen = gen;
    const sent: OutboxOp[] = [];
    this.running = this.run(force, sent).finally(() => {
      this.running = null;
      this.runningForced = false;
      if (sent.length) {
        try {
          this.onSent(sent);
        } catch {
          // A listener's failure doesn't undo the sends.
        }
      }
      // Signed out (or the sync hook unmounted) while this run was out: a
      // 401 mid-run signs out before this. Stay disarmed.
      if (this.wakeGen === gen) this.armWake();
    });
    return this.running;
  }

  /**
   * Sets one timer for when the head of the queue is next due (only the head
   * matters: nothing after a waiting item goes first). Replaces any earlier one.
   */
  private armWake() {
    this.clearWakeTimer();
    if (!this.onWake) return;
    const head = this.store.all().find((i) => i.status === 'pending');
    if (!head) return;
    const wake = this.onWake;
    this.wakeTimer = setTimeout(
      () => {
        this.wakeTimer = null;
        wake();
      },
      Math.max(0, head.nextAttemptAt - this.now()),
    );
  }

  /**
   * Drops the wake-up timer (sign-out, the sync hook unmounting), including
   * the one a run under way would set when it ends. The next flush sets it again.
   */
  cancelWake() {
    this.wakeGen++;
    this.clearWakeTimer();
  }

  private clearWakeTimer() {
    if (this.wakeTimer != null) clearTimeout(this.wakeTimer);
    this.wakeTimer = null;
  }

  private async run(force: boolean, sent: OutboxOp[]): Promise<FlushResult> {
    const result: FlushResult = { sent: 0, failed: 0, waiting: 0 };
    for (const item of this.store.all()) {
      if (item.status !== 'pending') continue;
      if (!force && item.nextAttemptAt > this.now()) {
        result.waiting = this.pendingCount();
        return result; // keep the order: nothing after a waiting item goes first
      }
      let outcome: Outcome;
      let error: string | undefined;
      // Taken out of the queue (Undo, Discard) since this run began.
      if (!this.snapshot.some((i) => i.id === item.id)) continue;
      this.sendingId = item.id;
      try {
        const res = await this.send(item);
        outcome = classify(res.status);
        error = res.error ?? (outcome === 'done' ? undefined : `HTTP ${res.status}`);
      } catch {
        // A thrown fetch is the network (offline, server unreachable);
        // the platform's error text means nothing to the user.
        outcome = 'retry';
        error = NO_CONNECTION;
      } finally {
        this.sendingId = null;
      }
      if (outcome === 'done') {
        this.store.remove(item.id);
        result.sent++;
        sent.push(item);
        this.changed();
        continue;
      }
      const attempts = item.attempts + 1;
      if (outcome === 'reject') {
        this.store.update(item.id, { status: 'failed', attempts, lastError: error ?? null });
        result.failed++;
        this.changed();
        continue;
      }
      this.store.update(item.id, { attempts, lastError: error ?? null, nextAttemptAt: this.now() + backoffMs(attempts) });
      this.changed();
      result.waiting = this.pendingCount();
      return result;
    }
    result.waiting = this.pendingCount();
    return result;
  }

  private pendingCount() {
    return this.store.all().filter((i) => i.status === 'pending').length;
  }

  /** Try a failed or waiting item again now. It starts over, so its control reads "saving", not "waiting". */
  retry(id: number) {
    this.store.update(id, { status: 'pending', nextAttemptAt: 0, attempts: 0, lastError: null, createdAt: this.now() });
    this.changed();
    return this.flush();
  }

  discard(id: number) {
    this.store.remove(id);
    this.changed();
    // The item behind a discarded one may be due sooner (or now).
    if (!this.running) this.armWake();
  }

  /** Forget everything (another account signed in: queued writes belong to the old one). */
  clear() {
    this.cancelWake();
    this.store.clear();
    this.changed();
  }
}

export type FlushResult = { sent: number; failed: number; waiting: number };

/** An OutboxStore in memory (tests). */
export class MemoryStore implements OutboxStore {
  private rows: OutboxItem[] = [];
  private next = 1;
  insert(item: Omit<OutboxItem, 'id'>) {
    const id = this.next++;
    this.rows.push({ ...item, id });
    return id;
  }
  all() {
    return this.rows.map((r) => ({ ...r }));
  }
  update(id: number, patch: Partial<Omit<OutboxItem, 'id'>>) {
    this.rows = this.rows.map((r) => (r.id === id ? { ...r, ...patch } : r));
  }
  remove(id: number) {
    this.rows = this.rows.filter((r) => r.id !== id);
  }
  clear() {
    this.rows = [];
  }
}
