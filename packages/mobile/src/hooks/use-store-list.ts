import { useRef, useSyncExternalStore } from 'react';

const NOTHING: readonly never[] = [];

const isSame = <Item>(left: readonly Item[], right: readonly Item[]) =>
  left.length === right.length && left.every((item, index) => item === right[index]);

/**
 * A few items out of a store, as one list that stays the same object until one of them is another one. So a
 * row that reads three of a thousand draws again for those three only.
 */
export function useStoreList<Item>(
  subscribe: (listener: () => void) => () => void,
  read: () => readonly Item[],
): readonly Item[] {
  const last = useRef<readonly Item[]>(NOTHING);
  const snapshot = () => {
    const items = read();
    if (!isSame(last.current, items)) {
      last.current = items;
    }
    return last.current;
  };
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
