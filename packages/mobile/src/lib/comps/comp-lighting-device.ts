import { useCallback, useSyncExternalStore } from 'react';
import { createMMKV } from 'react-native-mmkv';
import type { FollowerPhase } from './comp-follower-machine';

// Which comp this phone lights the board for (epic #8916, slice 6), per
// account: a host turns "This phone lights the board" on in the console, and
// the lighting follower (`use-comp-lighting-follower.ts`) runs for that comp
// until it is turned off. Phone-only: the server never hears of it. Also the
// follower's live status, so the console card can show it and ask for Take it
// back without owning the follower.

type MarkStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set' | 'remove'>;

const STORAGE_ID = 'boardsesh-comp-lighting-device-v1';

let storage: MarkStorage | null | undefined;
const markListeners = new Set<() => void>();
/** Marks this run only, when native storage is missing. */
const memoryMarks = new Map<string, string>();

function getStorage(): MarkStorage | null {
  if (storage === undefined) {
    try {
      storage = createMMKV({ id: STORAGE_ID });
    } catch {
      storage = null;
    }
  }
  return storage;
}

const markKey = (userId: string) => `lighting:${userId}`;

export function readLightingCompUuid(userId: string | null): string | null {
  if (!userId) {
    return null;
  }
  try {
    const store = getStorage();
    return store ? (store.getString(markKey(userId)) ?? null) : (memoryMarks.get(userId) ?? null);
  } catch {
    return null;
  }
}

/** This phone lights the board for `compUuid`, or for none (null). */
export function setLightingCompUuid(userId: string, compUuid: string | null): void {
  try {
    const store = getStorage();
    if (store) {
      if (compUuid) {
        store.set(markKey(userId), compUuid);
      } else {
        store.remove(markKey(userId));
      }
    } else if (compUuid) {
      memoryMarks.set(userId, compUuid);
    } else {
      memoryMarks.delete(userId);
    }
  } catch {
    return;
  }
  for (const listener of markListeners) {
    listener();
  }
}

function subscribeMarks(listener: () => void): () => void {
  markListeners.add(listener);
  return () => {
    markListeners.delete(listener);
  };
}

/** The comp this phone lights the board for, for this account; re-renders when it changes. */
export function useLightingCompUuid(userId: string | null): string | null {
  // A string or null, so `useSyncExternalStore` compares it by value.
  const read = useCallback(() => readLightingCompUuid(userId), [userId]);
  return useSyncExternalStore(subscribeMarks, read, read);
}

// ---- The follower's status --------------------------------------------------

export type FollowerStatus = { compUuid: string | null; phase: FollowerPhase };

const OFF: FollowerStatus = { compUuid: null, phase: 'off' };
let status: FollowerStatus = OFF;
let retakeRequests = 0;
const statusListeners = new Set<() => void>();

function emitStatus(): void {
  for (const listener of statusListeners) {
    listener();
  }
}

export function publishFollowerStatus(next: FollowerStatus): void {
  if (next.compUuid === status.compUuid && next.phase === status.phase) {
    return;
  }
  status = next;
  emitStatus();
}

/** Take it back (or Light it): the follower runs the connect path on its next step. */
export function requestFollowerRetake(): void {
  retakeRequests += 1;
  emitStatus();
}

export function getFollowerRetakeRequests(): number {
  return retakeRequests;
}

function subscribeStatus(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

const getStatus = () => status;
const getRetakes = () => retakeRequests;

export function useFollowerStatus(): FollowerStatus {
  return useSyncExternalStore(subscribeStatus, getStatus, getStatus);
}

export function useFollowerRetakeRequests(): number {
  return useSyncExternalStore(subscribeStatus, getRetakes, getRetakes);
}

/** For tests and stories. */
export function resetLightingDeviceForTests(testStorage?: MarkStorage | null): void {
  storage = testStorage;
  memoryMarks.clear();
  status = OFF;
  retakeRequests = 0;
}
