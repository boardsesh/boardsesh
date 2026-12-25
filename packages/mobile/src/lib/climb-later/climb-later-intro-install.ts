// What the Climb later introduction (#6002) has to remember on this phone: whether
// the app was here before favorites became Climb later, and which accounts have
// seen the sheet.
//
// One record, written the first time a bundle with this file runs, before the
// climber can do anything. It asks what an earlier version leaves behind only
// when somebody used it: a signed-in account, a finished first run, a board. No
// version number is read, so an install that jumps over several versions counts
// the same. A new install has none of the three, and its record keeps saying so
// after the climber signs in and picks a board.
//
// The record goes to SecureStore and to AsyncStorage, and either answers. Those
// two do not survive the same things: an iPhone's keychain outlives a deleted
// app and Android's backup brings AsyncStorage back. The traces above are in
// both, so a reinstall that finds a trace has to find the record as well.

import { CLIMB_LATER_INTRO_KEY, ONBOARDING_SEEN_KEY, type KeyValueStorage } from '@boardsesh/key-value-storage';
import { getStoredActiveBoard } from '../active-board-store';
import { nowMs } from '../clock';
import { reportError } from '../error-reporting';
import { readLocalUserId } from '../local-user-id';
import { getPreference, removePreference, setPreference } from '../preference-store';
import { secureStorePreferences } from '../preferences/secure-store-adapter';

export type ClimbLaterIntroInstall = {
  /** Somebody used the app on this phone before favorites became Climb later. */
  hadApp: boolean;
  /** When the record was written (epoch ms): an account made later never had favorites under that name. */
  at: number;
  /** The account signed in at that moment. It had the app, whatever its age. */
  userId: string | null;
  /** The accounts that have seen the sheet on this phone, the newest last. */
  seenBy: string[];
};

/** How many accounts the record remembers. A shared phone rarely has more than two. */
export const CLIMB_LATER_INTRO_SEEN_LIMIT = 20;

const asyncStoragePreferences: KeyValueStorage = {
  get: (key) => getPreference(key),
  set: (key, stored) => setPreference(key, stored),
  remove: (key) => removePreference(key),
};
const STORES: readonly KeyValueStorage[] = [secureStorePreferences, asyncStoragePreferences];

function parseInstall(stored: unknown): ClimbLaterIntroInstall | null {
  if (typeof stored !== 'object' || stored === null) {
    return null;
  }
  const { hadApp, at, userId, seenBy } = stored as Partial<Record<keyof ClimbLaterIntroInstall, unknown>>;
  if (typeof hadApp !== 'boolean' || typeof at !== 'number' || !Number.isFinite(at)) {
    return null;
  }
  return {
    hadApp,
    at,
    userId: typeof userId === 'string' ? userId : null,
    seenBy: Array.isArray(seenBy) ? seenBy.filter((entry): entry is string => typeof entry === 'string') : [],
  };
}

/** The older of the two copies, with everybody either of them has seen. */
export function mergeInstallCopies(copies: readonly ClimbLaterIntroInstall[]): ClimbLaterIntroInstall | null {
  if (copies.length === 0) {
    return null;
  }
  const oldest = copies.reduce((earliest, copy) => (copy.at < earliest.at ? copy : earliest));
  return { ...oldest, seenBy: [...new Set(copies.flatMap((copy) => copy.seenBy))] };
}

async function writeInstall(install: ClimbLaterIntroInstall): Promise<void> {
  const writes = await Promise.allSettled(STORES.map((store) => store.set(CLIMB_LATER_INTRO_KEY, install)));
  for (const write of writes) {
    if (write.status === 'rejected') {
      reportError(write.reason, { tags: { source: 'climb-later-intro', op: 'write-install' } });
    }
  }
}

async function readOrWriteInstall(): Promise<ClimbLaterIntroInstall | null> {
  const reads = await Promise.allSettled(STORES.map((store) => store.get<unknown>(CLIMB_LATER_INTRO_KEY)));
  const copies = reads.flatMap((read) => (read.status === 'fulfilled' ? (parseInstall(read.value) ?? []) : []));
  const known = mergeInstallCopies(copies);
  if (known) {
    return known;
  }
  // A store that did not answer may hold the record. Writing a second one now
  // could show the sheet twice.
  if (reads.some((read) => read.status === 'rejected')) {
    return null;
  }
  const [userId, onboardingSeen, activeBoard] = await Promise.all([
    readLocalUserId(),
    secureStorePreferences.get<boolean>(ONBOARDING_SEEN_KEY),
    getStoredActiveBoard(),
  ]);
  const install: ClimbLaterIntroInstall = {
    hadApp: userId !== undefined || onboardingSeen === true || activeBoard !== null,
    at: nowMs(),
    userId: userId ?? null,
    seenBy: [],
  };
  await writeInstall(install);
  return install;
}

let loading: Promise<ClimbLaterIntroInstall | null> | null = null;
let current: ClimbLaterIntroInstall | null = null;

/**
 * The record, written now if this is the first run with it. Null when the
 * phone's storage did not answer: nothing is decided then, and the next launch
 * asks again.
 */
export function loadClimbLaterIntroInstall(): Promise<ClimbLaterIntroInstall | null> {
  loading ??= readOrWriteInstall().then(
    (install) => {
      current = install;
      return install;
    },
    () => null,
  );
  return loading;
}

/** The record as it stands, once it has loaded. */
export function readClimbLaterIntroInstall(): ClimbLaterIntroInstall | null {
  return current;
}

/** This account has seen the sheet here. Kept for this launch even when the phone cannot store it. */
export function markClimbLaterIntroSeen(userId: string): void {
  if (!current || current.seenBy.includes(userId)) {
    return;
  }
  current = { ...current, seenBy: [...current.seenBy, userId].slice(-CLIMB_LATER_INTRO_SEEN_LIMIT) };
  void writeInstall(current);
}

/** Test seam: a cold start. The phone's storage keeps what it holds. */
export function resetClimbLaterIntroInstallForTests(): void {
  loading = null;
  current = null;
}
