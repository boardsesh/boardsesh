import { useSyncExternalStore } from 'react';
import { createMMKV } from 'react-native-mmkv';
import { nowMs } from './clock';

/**
 * What this phone keeps for the crew rings on Home, for the one account it names. Every account boundary forgets
 * it (`clearAccountScopedCaches`).
 *
 * - `hadRings`: whether the row had anything last time, undefined when this phone doesn't know. A cold start holds the
 *   row's place unless there was nobody, so the answer doesn't push Home down.
 * - `marks`: per climber the newest video they had when their ring was opened, as the server wrote its time. They
 *   count only while the watch history is off: the server then calls everything unwatched, and no ring would ever
 *   clear. They are made either way, because this phone can be the last to hear that the history went off. They
 *   never leave the phone.
 */
export type CrewRingsMemory = { hadRings: boolean | undefined; marks: Readonly<Record<string, string>> };
type Kept = CrewRingsMemory & { account: string };
type MemoryStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set' | 'remove'>;

const STORAGE_ID = 'boardsesh-crew-rings-v1';
const KEY = 'rings';
const NOTHING: CrewRingsMemory = { hadRings: undefined, marks: {} };
/** The server only lists videos of 14 days, so an older mark can't hide anything. */
const MARK_KEPT_MS = 15 * 24 * 60 * 60_000;

let storage: MemoryStorage | null | undefined;
/** Undefined until it was read. */
let kept: Kept | null | undefined;
const listeners = new Set<() => void>();

function getStorage(): MemoryStorage | null {
  if (storage === undefined) {
    try {
      storage = createMMKV({ id: STORAGE_ID });
    } catch {
      // No native storage: the marks last as long as this run of the app.
      storage = null;
    }
  }
  return storage;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function readKept(): Kept | null {
  try {
    const stored: unknown = JSON.parse(getStorage()?.getString(KEY) ?? 'null');
    if (!isRecord(stored) || typeof stored.account !== 'string') {
      return null;
    }
    const marks = isRecord(stored.marks)
      ? Object.fromEntries(
          Object.entries(stored.marks).filter((mark): mark is [string, string] => typeof mark[1] === 'string'),
        )
      : {};
    const hadRings = typeof stored.hadRings === 'boolean' ? stored.hadRings : undefined;
    return { account: stored.account, hadRings, marks };
  } catch {
    return null;
  }
}

function become(next: Kept | null) {
  kept = next;
  try {
    if (next) {
      getStorage()?.set(KEY, JSON.stringify(next));
    } else {
      getStorage()?.remove(KEY);
    }
  } catch {
    // It still holds for this run.
  }
  for (const listener of listeners) {
    listener();
  }
}

const current = (): Kept | null => (kept === undefined ? (kept = readKept()) : kept);

/** The same object until something changes. */
export function readCrewRingsMemory(account: string | undefined): CrewRingsMemory {
  const memory = current();
  return memory !== null && memory.account === account ? memory : NOTHING;
}

/** For the first frame, when the account is still being read. The record goes with every sign-out, so it is theirs. */
export const hadRingsLastTime = (): boolean | undefined => current()?.hadRings;

export function rememberHadRings(account: string, hadRings: boolean): void {
  const { hadRings: before, marks } = readCrewRingsMemory(account);
  if (before !== hadRings) {
    become({ account, hadRings, marks });
  }
}

/** Their videos up to `latestPostedAt` are not new to this climber any more. */
export function markCrewRingOpened(account: string, climberId: string, latestPostedAt: string): void {
  const { hadRings, marks } = readCrewRingsMemory(account);
  const oldest = nowMs() - MARK_KEPT_MS;
  const recent = Object.entries(marks).filter(([, postedAt]) => Date.parse(postedAt) >= oldest);
  become({ account, hadRings, marks: { ...Object.fromEntries(recent), [climberId]: latestPostedAt } });
}

/** They turned the watch history on or off, or cleared it. */
export function forgetCrewRingMarks(): void {
  const memory = current();
  if (memory && Object.keys(memory.marks).length > 0) {
    become({ ...memory, marks: {} });
  }
}

/** The account is leaving. */
export function forgetCrewRings(): void {
  become(null);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useCrewRingsMemory(account: string | undefined): CrewRingsMemory {
  const read = () => readCrewRingsMemory(account);
  return useSyncExternalStore(subscribe, read, read);
}

/** Test seam: the next read is from this storage, or from none. */
export function resetCrewRingsMemoryForTests(testStorage?: MemoryStorage | null): void {
  storage = testStorage;
  kept = undefined;
}
