import { createMMKV } from 'react-native-mmkv';

// The last `profile-summary` value PostHog sent on this phone (#8682), so a cold open draws the Profile
// it drew last time instead of the old sub-tabs until the flags arrive. See `useProfileSummaryChoice`.
// Per account, like the flag: every account boundary forgets it (`clearAccountScopedCaches`).

type ChoiceStorage = Pick<ReturnType<typeof createMMKV>, 'getBoolean' | 'set' | 'remove'>;

const STORAGE_ID = 'boardsesh-profile-summary-choice-v1';
const ENABLED_KEY = 'enabled';

let storage: ChoiceStorage | null | undefined;

function getStorage(): ChoiceStorage | null {
  if (storage === undefined) {
    try {
      storage = createMMKV({ id: STORAGE_ID });
    } catch {
      // No native storage (a broken install): the Profile follows the live flag alone.
      storage = null;
    }
  }
  return storage;
}

/** The value PostHog last sent for `profile-summary` on this phone; false when none was kept. */
export function readRememberedProfileSummary(): boolean {
  try {
    return getStorage()?.getBoolean(ENABLED_KEY) === true;
  } catch {
    return false;
  }
}

export function rememberProfileSummary(enabled: boolean): void {
  try {
    getStorage()?.set(ENABLED_KEY, enabled);
  } catch {
    // Not kept: the next cold open waits for PostHog, as it did before.
  }
}

/** Forget the kept value. Called at every account boundary. */
export function clearRememberedProfileSummary(): void {
  try {
    getStorage()?.remove(ENABLED_KEY);
  } catch {
    // Nothing to forget.
  }
}

/** Test seam: bind the next read to this storage (or to none). */
export function resetProfileSummaryChoiceForTests(testStorage?: ChoiceStorage | null): void {
  storage = testStorage;
}
