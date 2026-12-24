import { useEffect, useState } from 'react';

import type { OutboxItem } from './outbox';

/** How long a write may be on its first attempt before anything says it's waiting. */
export const WAITING_AFTER_MS = 1200;

/**
 * True once the oldest queued write has waited `graceMs`, and from then on
 * until there is none: when one overdue write is sent and the next is
 * still queued, it stays true rather than blinking out and back.
 */
export function useOverdue(oldest: number | undefined, graceMs = WAITING_AFTER_MS) {
  // A write left from before the app was closed is overdue from the first frame.
  const [due, setDue] = useState(() => oldest !== undefined && oldest + graceMs <= Date.now());
  // The queue drained: the next write gets its grace period again.
  if (oldest === undefined && due) setDue(false);
  useEffect(() => {
    if (oldest === undefined || due) return;
    const t = setTimeout(() => setDue(true), Math.max(0, oldest + graceMs - Date.now()));
    return () => clearTimeout(t);
  }, [oldest, graceMs, due]);
  return due && oldest !== undefined;
}

export type SaveState = 'none' | 'saving' | 'waiting' | 'failed';

/** What a control says about its write (see writes.ts): saving, waiting (slow or offline), refused, or nothing. */
export function useSaveState(item: OutboxItem | undefined): SaveState {
  const pending = item?.status === 'pending';
  const overdue = useOverdue(pending ? item.createdAt : undefined);
  if (!item) return 'none';
  if (!pending) return 'failed';
  return overdue || item.attempts > 0 ? 'waiting' : 'saving';
}
