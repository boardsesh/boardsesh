import { useCallback, useSyncExternalStore } from 'react';
import { createMMKV } from 'react-native-mmkv';
import {
  climbLaterShelfSeen,
  NEW_CLIMB_LATER_SHELF_RECORD,
  type ClimbLaterShelfRecord,
  type ClimbLaterShelfTurn,
} from './climb-later-shelf-rule';

/**
 * What this phone remembers of the Climb later shelf on Climbs, one entry per
 * account. It survives a sign-out, so the same climber coming back is not shown a
 * shelf they hid, and never reaches the server.
 *
 * Its own MMKV instance rather than a typed setting: the keys are dynamic, and a
 * write must not re-render every settings reader.
 */
type ShelfStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set'>;

const STORAGE_ID = 'boardsesh-climb-later-shelf-v1';

/** What a read that failed answers: showing a shelf the climber hid is worse than leaving it out. */
const UNREADABLE: ClimbLaterShelfRecord = { hidden: true, shownDay: null, lastSeenAt: null };

let storage: ShelfStorage | null | undefined;
const listeners = new Set<() => void>();

function getStorage(): ShelfStorage | null {
  if (storage === undefined) {
    try {
      storage = createMMKV({ id: STORAGE_ID });
    } catch {
      storage = null;
    }
  }
  return storage;
}

function isRecord(value: unknown): value is ClimbLaterShelfRecord {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { hidden, shownDay, lastSeenAt } = value as Record<string, unknown>;
  return (
    typeof hidden === 'boolean' &&
    (shownDay === null || typeof shownDay === 'string') &&
    (lastSeenAt === null || typeof lastSeenAt === 'number')
  );
}

export function readClimbLaterShelf(userId: string): ClimbLaterShelfRecord {
  const store = getStorage();
  if (!store) {
    return UNREADABLE;
  }
  try {
    const stored = store.getString(userId);
    if (stored === undefined) {
      return NEW_CLIMB_LATER_SHELF_RECORD;
    }
    const parsed: unknown = JSON.parse(stored);
    return isRecord(parsed) ? parsed : UNREADABLE;
  } catch {
    return UNREADABLE;
  }
}

function write(userId: string, record: ClimbLaterShelfRecord): void {
  try {
    getStorage()?.set(userId, JSON.stringify(record));
  } catch {
    // Not remembered. The next read answers with what is stored.
  }
}

/**
 * Keep when the shelf was seen. Tells nobody: only hiding it changes what is
 * drawn. A record that cannot be read is left alone, or one bad read would hide
 * the shelf for good.
 */
export function noteClimbLaterShelfSeen(userId: string, turn: ClimbLaterShelfTurn, now: number): void {
  const record = readClimbLaterShelf(userId);
  if (record !== UNREADABLE) {
    write(userId, climbLaterShelfSeen(record, turn, now));
  }
}

/** Hide the shelf for good (true), or bring it back (false), on every board. */
export function setClimbLaterShelfHidden(userId: string, hidden: boolean): void {
  const record = readClimbLaterShelf(userId);
  write(userId, record === UNREADABLE ? { ...NEW_CLIMB_LATER_SHELF_RECORD, hidden } : { ...record, hidden });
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

/** Whether this account hid the shelf. True for nobody, and for a store that cannot be read. */
export function useClimbLaterShelfHidden(userId: string | null): boolean {
  const readHidden = useCallback(() => userId === null || readClimbLaterShelf(userId).hidden, [userId]);
  return useSyncExternalStore(subscribe, readHidden, readHidden);
}

/** For tests: swap the storage handle and forget the listeners. */
export function resetClimbLaterShelfForTests(testStorage?: ShelfStorage | null): void {
  storage = testStorage;
  listeners.clear();
}
