import { onAction, pending, publish, remove, setShortcuts } from 'shortcuts';

import { shortcutsOf, type Snapshot } from './words';

// Android: app functions answer from the snapshot, and the shortcuts under the icon follow it.

export type Action = { id: string; name: string; params: Record<string, unknown>; createdAt: number };

export async function publishSnapshot(s: Snapshot | null) {
  await Promise.all([publish(s), setShortcuts(s ? shortcutsOf(s) : [])]);
}
export const pendingActions = async (): Promise<Action[]> => pending();
export const removeAction = async (id: string) => remove(id);
export const onNewAction = (listener: () => void) => onAction(listener);
