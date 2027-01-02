// The gyms whose Wi-Fi row on Home is done with: the climber joined the network, or hid the row with its ✕. It
// comes back when staff change the network, as what they joined may no longer be it.
//
// On the phone only, stamped with the account, and gone at sign-out (ble/remembered-boards-sign-out.ts). Gyms'
// ids and when staff last saved the network, never its name or password.

import { useSyncExternalStore } from 'react';
import { createMMKV } from 'react-native-mmkv';
import type { GymGuestWifi } from './guest-wifi-requests';

type WifiVersion = Pick<GymGuestWifi, 'gymUuid' | 'updatedAt'>;
/** Oldest first. */
type Kept = { userId: string; answered: readonly WifiVersion[] };
type RowStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set' | 'remove'>;

/** The oldest go beyond this many. */
export const MAX_ANSWERED_ROWS = 50;

const STORAGE_ID = 'boardsesh-gym-wifi-rows-v1';
const KEY = 'answered';
const NOTHING: readonly WifiVersion[] = [];

let storage: RowStorage | null | undefined;
// Undefined until read. In memory too, so it holds for this run without storage.
let kept: Kept | null | undefined;
const listeners = new Set<() => void>();

function getStorage(): RowStorage | null {
  if (storage === undefined) {
    try {
      storage = createMMKV({ id: STORAGE_ID });
    } catch {
      storage = null;
    }
  }
  return storage;
}

const isRecord = (candidate: unknown): candidate is Record<string, unknown> =>
  typeof candidate === 'object' && candidate !== null;

function parseKept(stored: string | undefined): Kept | null {
  const parsed: unknown = JSON.parse(stored ?? 'null');
  if (!isRecord(parsed) || typeof parsed.userId !== 'string' || !Array.isArray(parsed.answered)) {
    return null;
  }
  const answered = parsed.answered.flatMap((row: unknown) =>
    isRecord(row) && typeof row.gymUuid === 'string' && typeof row.updatedAt === 'string'
      ? [{ gymUuid: row.gymUuid, updatedAt: row.updatedAt }]
      : [],
  );
  return { userId: parsed.userId, answered };
}

function answeredBy(userId: string): readonly WifiVersion[] {
  if (kept === undefined) {
    try {
      kept = parseKept(getStorage()?.getString(KEY));
    } catch {
      kept = null;
    }
  }
  return kept?.userId === userId ? kept.answered : NOTHING;
}

const notify = () => listeners.forEach((listener) => listener());

const isAnswered = (userId: string, { gymUuid, updatedAt }: WifiVersion): boolean =>
  answeredBy(userId).some((row) => row.gymUuid === gymUuid && row.updatedAt === updatedAt);

/** They joined this network, or hid its row. */
export function answerWifiRow(userId: string, { gymUuid, updatedAt }: WifiVersion): void {
  if (isAnswered(userId, { gymUuid, updatedAt })) {
    return;
  }
  const others = answeredBy(userId).filter((row) => row.gymUuid !== gymUuid);
  kept = { userId, answered: [...others, { gymUuid, updatedAt }].slice(-MAX_ANSWERED_ROWS) };
  try {
    getStorage()?.set(KEY, JSON.stringify(kept));
  } catch {
    // It still holds in memory for this run.
  }
  notify();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Whether this climber is done with this network's row. False while there is nothing to be done with. */
export function useIsWifiRowAnswered(userId: string | null, network: WifiVersion | null): boolean {
  const read = () => userId !== null && network !== null && isAnswered(userId, network);
  return useSyncExternalStore(subscribe, read, read);
}

/** Sign-out. */
export function forgetAnsweredWifiRows(): void {
  kept = null;
  try {
    getStorage()?.remove(KEY);
  } catch {
    // Stamped with the account, so the next one reads nothing of it.
  }
  notify();
}

/** For tests: a cold start, with the storage handle swapped. */
export function resetAnsweredWifiRowsForTests(testStorage?: RowStorage | null): void {
  storage = testStorage;
  kept = undefined;
  listeners.clear();
}
