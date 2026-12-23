import { createContext, type PropsWithChildren, use, useSyncExternalStore } from 'react';

// Which rows of a long list are on screen. A list keeps rows mounted well
// past its edges, so being mounted doesn't mean being seen.

export type VisibleRows = { get: () => ReadonlySet<string>; set: (keys: ReadonlySet<string>) => void; subscribe: (l: () => void) => () => void };

export function visibleRows(): VisibleRows {
  let keys: ReadonlySet<string> = new Set();
  const listeners = new Set<() => void>();
  return {
    get: () => keys,
    set: (next) => {
      keys = next;
      listeners.forEach((l) => l());
    },
    subscribe: (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}

const Row = createContext<{ rows: VisibleRows; id: string } | null>(null);

export function RowOnScreen({ rows, id, children }: PropsWithChildren<{ rows: VisibleRows; id: string }>) {
  return <Row value={{ rows, id }}>{children}</Row>;
}

const never = () => () => {};

/** Whether the list row this is in can be seen; true outside such a list. */
export function useRowOnScreen(): boolean {
  const row = use(Row);
  return useSyncExternalStore(row?.rows.subscribe ?? never, () => !row || row.rows.get().has(row.id));
}
