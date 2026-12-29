import { createMMKV } from 'react-native-mmkv';
import type { TaskRecord } from '@boardsesh/long-tasks';
import { parseSavedTasks, saveTasks } from './saved-tasks';

// Its own MMKV instance with one list per owner: the tasks that failed or were stopped, which no engine remembers.
// Everything else is the engines' to keep, and is told to the registry again at every start.
const STORAGE_ID = 'boardsesh-long-tasks-v1';
const ACCOUNT_PREFIX = 'account:';
/** Work that belongs to nobody. */
const DEVICE_KEY = 'device';

const keyOf = (owner: string | null) => (owner === null ? DEVICE_KEY : ACCOUNT_PREFIX + owner);

export type TaskStorage = {
  readonly read: (owner: string | null) => readonly TaskRecord[];
  /** Replaces the owner's list. Rows that did not end badly are left out. */
  readonly write: (owner: string | null, records: readonly TaskRecord[]) => void;
  /** Takes every account's list off the phone but `keep`'s. What belongs to nobody stays. */
  readonly forgetAccounts: (keep: string | null) => void;
};

type Phone = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set' | 'remove' | 'getAllKeys'>;

/** A phone that can't read or write its storage still shows the tasks of this run. */
function quietly<Answer>(use: () => Answer, otherwise: Answer): Answer {
  try {
    return use();
  } catch {
    return otherwise;
  }
}

/** Opens nothing until something is read or written. */
export function createTaskStorage(
  now: () => number,
  open: () => Phone = () => createMMKV({ id: STORAGE_ID }),
): TaskStorage {
  let opened: Phone | null = null;
  const phone = () => (opened ??= open());
  return {
    read: (owner) => quietly(() => parseSavedTasks(phone().getString(keyOf(owner)) ?? null, owner, now()), []),
    write: (owner, records) =>
      quietly(() => {
        const saved = saveTasks(records, now());
        if (saved === null) {
          phone().remove(keyOf(owner));
        } else {
          phone().set(keyOf(owner), saved);
        }
      }, undefined),
    forgetAccounts: (keep) =>
      quietly(() => {
        for (const key of phone().getAllKeys()) {
          if (key.startsWith(ACCOUNT_PREFIX) && (keep === null || key !== keyOf(keep))) {
            phone().remove(key);
          }
        }
      }, undefined),
  };
}
