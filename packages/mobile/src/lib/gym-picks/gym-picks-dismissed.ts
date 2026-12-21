import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { createMMKV } from 'react-native-mmkv';

/**
 * Gyms whose "New here?" shelf a climber hid with its ✕, one key per gym
 * (`gymPicksDismissed:{gymUuid}`). One tap hides the shelf for that gym on
 * every surface that shows it: the gym page and Climbs. The gym page's ⋯ menu
 * brings it back. Phone-only, no server state.
 *
 * Its own MMKV instance rather than a typed setting: the keys are dynamic, and
 * a write must not re-render every settings reader.
 */
type DismissedStorage = Pick<ReturnType<typeof createMMKV>, 'getBoolean' | 'set' | 'remove'>;

const STORAGE_ID = 'boardsesh-gym-picks-dismissed-v1';

let storage: DismissedStorage | null | undefined;
let version = 0;
const listeners = new Set<() => void>();

function getStorage(): DismissedStorage | null {
  if (storage === undefined) {
    try {
      storage = createMMKV({ id: STORAGE_ID });
    } catch {
      // No native storage (a test, a broken install): nothing can be hidden.
      storage = null;
    }
  }
  return storage;
}

export function gymPicksDismissedKey(gymUuid: string): string {
  return `gymPicksDismissed:${gymUuid}`;
}

export function isGymPicksDismissed(gymUuid: string): boolean {
  try {
    return getStorage()?.getBoolean(gymPicksDismissedKey(gymUuid)) === true;
  } catch {
    return false;
  }
}

function notify(): void {
  version += 1;
  for (const listener of listeners) {
    listener();
  }
}

/** Hide (true) or bring back (false) one gym's shelf. */
export function setGymPicksDismissed(gymUuid: string, dismissed: boolean): void {
  const store = getStorage();
  if (!store) {
    return;
  }
  try {
    if (dismissed) {
      store.set(gymPicksDismissedKey(gymUuid), true);
    } else {
      store.remove(gymPicksDismissedKey(gymUuid));
    }
  } catch {
    return;
  }
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getVersion = () => version;

export type GymPicksDismissal = {
  dismissed: boolean;
  dismiss: () => void;
  restore: () => void;
};

/** Whether this gym's shelf is hidden, and the two writes. Every reader re-renders on a write. */
export function useGymPicksDismissed(gymUuid: string | null): GymPicksDismissal {
  // Subscribed for the re-render a write causes; the read itself is a synchronous MMKV lookup.
  useSyncExternalStore(subscribe, getVersion, getVersion);
  const dismissed = gymUuid === null ? false : isGymPicksDismissed(gymUuid);
  const dismiss = useCallback(() => {
    if (gymUuid !== null) {
      setGymPicksDismissed(gymUuid, true);
    }
  }, [gymUuid]);
  const restore = useCallback(() => {
    if (gymUuid !== null) {
      setGymPicksDismissed(gymUuid, false);
    }
  }, [gymUuid]);
  return useMemo(() => ({ dismissed, dismiss, restore }), [dismissed, dismiss, restore]);
}

/** For tests: swap the storage handle and forget the listeners. */
export function resetGymPicksDismissedForTests(testStorage?: DismissedStorage | null): void {
  storage = testStorage;
  version = 0;
  listeners.clear();
}
