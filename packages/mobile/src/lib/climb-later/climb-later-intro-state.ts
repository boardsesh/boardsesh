import { useCallback, useSyncExternalStore } from 'react';
import { createMMKV } from 'react-native-mmkv';
import { CLIMB_LATER_INTRO_ACCOUNTS_BEFORE, isClimbLaterIntroAccount } from './climb-later-intro-rule';

/**
 * Which accounts are done with the Climb later introduction (#6002) on this
 * phone: they have seen it, or are too new to be told. One entry per account,
 * read without waiting, so a launch that owes nothing costs one lookup.
 */
type IntroStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set'>;

const STORAGE_ID = 'boardsesh-climb-later-intro-v1';
const SEEN = 'seen';

let storage: IntroStorage | null | undefined;
/** Seen in this launch, so a phone that cannot store it does not show the sheet twice in a row. */
const seenThisLaunch = new Set<string>();
/** How often the sheet opened in this launch and was gone before it was on screen. */
const unseenTries = new Map<string, number>();
/** A phone that has refused the sheet this often is left alone until the next launch. */
const MAX_UNSEEN_TRIES = 2;
const listeners = new Set<() => void>();

function getStorage(): IntroStorage | null {
  if (storage === undefined) {
    try {
      storage = createMMKV({ id: STORAGE_ID });
    } catch {
      storage = null;
    }
  }
  return storage;
}

function settle(userId: string, answer: string): void {
  try {
    getStorage()?.set(userId, answer);
  } catch {
    // Not remembered. The next launch asks again.
  }
  tellListeners();
}

function tellListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

/**
 * Nothing is owed to this account here, or nothing more in this launch. True as
 * well when the phone's storage cannot be read: never nag.
 */
export function isClimbLaterIntroSettled(userId: string): boolean {
  if (seenThisLaunch.has(userId) || (unseenTries.get(userId) ?? 0) >= MAX_UNSEEN_TRIES) {
    return true;
  }
  const store = getStorage();
  if (!store) {
    return true;
  }
  try {
    const answer = store.getString(userId);
    // "Too new" holds only for the date it was judged by: release day moves that date.
    return answer === SEEN || answer === CLIMB_LATER_INTRO_ACCOUNTS_BEFORE;
  } catch {
    return true;
  }
}

export function markClimbLaterIntroSeen(userId: string): void {
  seenThisLaunch.add(userId);
  settle(userId, SEEN);
}

/** The sheet went before it was on screen. Never stored, so the next launch still owes it. */
export function noteClimbLaterIntroUnseen(userId: string): void {
  unseenTries.set(userId, (unseenTries.get(userId) ?? 0) + 1);
  tellListeners();
}

/** Nothing sure to say in this launch. Nothing watches for a quiet moment any more, and the next launch still owes it. */
export function giveUpClimbLaterIntroForLaunch(userId: string): void {
  unseenTries.set(userId, MAX_UNSEEN_TRIES);
  tellListeners();
}

/** The account was made after the change: its date need not be read again. */
export function markClimbLaterIntroNotOwed(userId: string): void {
  settle(userId, CLIMB_LATER_INTRO_ACCOUNTS_BEFORE);
}

/** For another launch prompt that lets the introduction go first. */
export function isClimbLaterIntroAhead(userId: string, accountCreatedAt: string | undefined): boolean {
  return isClimbLaterIntroAccount(accountCreatedAt) === true && !isClimbLaterIntroSettled(userId);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** `isClimbLaterIntroAhead`, and an answer again when the introduction was seen or gave up. */
export function useClimbLaterIntroAhead(userId: string | undefined, accountCreatedAt: string | undefined): boolean {
  const readAhead = useCallback(
    () => userId !== undefined && isClimbLaterIntroAhead(userId, accountCreatedAt),
    [userId, accountCreatedAt],
  );
  return useSyncExternalStore(subscribe, readAhead, readAhead);
}

export function useClimbLaterIntroSettled(userId: string): boolean {
  // The subscribed snapshot itself: React Compiler would keep the first answer of a plain read.
  const readSettled = useCallback(() => isClimbLaterIntroSettled(userId), [userId]);
  return useSyncExternalStore(subscribe, readSettled, readSettled);
}

/** For tests: a cold start, on the same storage or on another one. */
export function resetClimbLaterIntroStateForTests(testStorage?: IntroStorage | null): void {
  storage = testStorage;
  seenThisLaunch.clear();
  unseenTries.clear();
  listeners.clear();
}
