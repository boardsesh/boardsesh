import { useSyncExternalStore } from 'react';
import { createMMKV } from 'react-native-mmkv';
import { newBenchmarksSeenKey } from '@boardsesh/new-benchmarks';

/**
 * When a climber last opened a new-benchmarks shelf's full list, per account
 * and fit (`newBenchmarksSeen:{viewerId}:{fitKey}`, an ISO date). The Home shelf
 * stays hidden until a mark newer than that lands. Phone-only, no server state
 * (docs/data/new-benchmarks.md).
 *
 * Its own MMKV instance rather than a typed setting: the keys are dynamic, and
 * a write must not re-render every settings reader. The viewer id is in the
 * key, so one account's seen marks never hide another's shelf on a shared phone.
 */
type SeenStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set'>;

const STORAGE_ID = 'boardsesh-new-benchmarks-seen-v1';

let storage: SeenStorage | null | undefined;
let version = 0;
const listeners = new Set<() => void>();

function getStorage(): SeenStorage | null {
  if (storage === undefined) {
    try {
      storage = createMMKV({ id: STORAGE_ID });
    } catch {
      // No native storage (a test, a broken install): the shelf simply never hides.
      storage = null;
    }
  }
  return storage;
}

export function readNewBenchmarksSeenAt(viewerId: string, fitKey: string): string | null {
  try {
    return getStorage()?.getString(newBenchmarksSeenKey(viewerId, fitKey)) ?? null;
  } catch {
    return null;
  }
}

/** Record that the climber opened these shelves' list now. */
export function markNewBenchmarksSeen(viewerId: string, fitKeys: readonly string[], seenAt: Date = new Date()): void {
  const store = getStorage();
  if (!store || fitKeys.length === 0) {
    return;
  }
  const value = seenAt.toISOString();
  try {
    for (const fitKey of fitKeys) {
      store.set(newBenchmarksSeenKey(viewerId, fitKey), value);
    }
  } catch {
    return;
  }
  version += 1;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getVersion = () => version;

/** A number that changes whenever a seen mark is written, so a reader re-renders and reads again. */
export function useNewBenchmarksSeenVersion(): number {
  return useSyncExternalStore(subscribe, getVersion, getVersion);
}

/** For tests: forget the storage handle and the listeners. */
export function resetNewBenchmarksSeenForTests(testStorage?: SeenStorage | null): void {
  storage = testStorage;
  version = 0;
  listeners.clear();
}
