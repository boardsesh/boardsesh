import { useSyncExternalStore } from 'react';
import { createMMKV } from 'react-native-mmkv';

// Until when a climber has seen the beta of their projects, by climb: when the newest video was posted at the
// time they watched from Home. Only for whoever has no watch history: the server then says forever that they
// watched nothing. Phone-only, for the one account in the record, and it goes with that account
// (`clearAccountScopedCaches`), with Clear watch history and with a turn of its switch.

type SeenStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set' | 'remove'>;
type Marks = Readonly<Record<string, string>>;
type Seen = { account: string; marks: Marks };

const STORAGE_ID = 'boardsesh-project-beta-seen-v1';
const KEY = 'seen';
/** Home asks about ten projects. The oldest marks go first. */
const MOST_KEPT = 100;
const NO_MARKS: Marks = {};

let opened: SeenStorage | null = null;
const storage = () => (opened ??= createMMKV({ id: STORAGE_ID }));
/** Undefined until it was read. */
let seen: Seen | null | undefined;
const listeners = new Set<() => void>();

function read(): Seen | null {
  try {
    const kept = JSON.parse(storage().getString(KEY) ?? 'null') as Partial<Seen> | null;
    return typeof kept?.account === 'string' && typeof kept.marks === 'object' && kept.marks !== null
      ? { account: kept.account, marks: kept.marks }
      : null;
  } catch {
    return null;
  }
}

function become(next: Seen | null) {
  seen = next;
  for (const listener of listeners) {
    listener();
  }
}

/** The same object until a mark changes. */
export function projectBetaMarks(account: string | undefined): Marks {
  if (seen === undefined) {
    seen = read();
  }
  return account !== undefined && seen?.account === account ? seen.marks : NO_MARKS;
}

/** `postedAt` is of the newest video that was on the card. A mark never goes back in time. */
export function markProjectBetaSeen(account: string, climbUuid: string, postedAt: string): void {
  const { [climbUuid]: before, ...others } = projectBetaMarks(account);
  if (before !== undefined && Date.parse(before) >= Date.parse(postedAt)) {
    return;
  }
  const marks = Object.fromEntries([...Object.entries(others), [climbUuid, postedAt]].slice(-MOST_KEPT));
  const next = { account, marks };
  try {
    storage().set(KEY, JSON.stringify(next));
  } catch {
    // It still holds until the app is closed.
  }
  become(next);
}

export function forgetProjectBetaSeen(): void {
  try {
    storage().remove(KEY);
  } catch {
    // Nothing to forget.
  }
  become(null);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useProjectBetaMarks = (account: string | undefined): Marks =>
  useSyncExternalStore(
    subscribe,
    () => projectBetaMarks(account),
    () => NO_MARKS,
  );
