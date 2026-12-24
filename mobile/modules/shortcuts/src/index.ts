import { requireOptionalNativeModule } from 'expo';

/** One shortcut on the app's icon. The id also picks its icon. */
export type Shortcut = { id: 'next' | 'log' | 'watchlist' | 'search'; label: string; longLabel: string; url: string };

/** Something an app function was asked to do, to be queued by the app. */
export type Action = { id: string; name: string; params: Record<string, unknown>; createdAt: number };

type Native = {
  setShortcuts(list: Shortcut[]): Promise<void>;
  publish(json: string | null): Promise<void>;
  pending(): string;
  remove(id: string): void;
  addListener(event: 'onAction', listener: () => void): { remove(): void };
};

// Android only; on iOS app-intents/ does this.
const native = requireOptionalNativeModule<Native>('Shortcuts');

export const setShortcuts = (list: Shortcut[]) => native?.setShortcuts(list) ?? Promise.resolve();
/** What the app functions answer from; null empties it. */
export const publish = (snapshot: object | null) => native?.publish(snapshot && JSON.stringify(snapshot)) ?? Promise.resolve();
export const pending = (): Action[] => (native ? (JSON.parse(native.pending()) as Action[]) : []);
export const remove = (id: string) => native?.remove(id);
export const onAction = (listener: () => void) => native?.addListener('onAction', listener);
