import { createMMKV } from 'react-native-mmkv';

/**
 * Gyms whose staff have already been told their first pick is live, one key per
 * gym (`gymPicksLivePromptSeen:{gymUuid}`). The picks editor shows the "Your
 * picks are live" card once, the first time a gym goes from no picks to one, and
 * never again on this phone. Phone-only, no server state.
 *
 * Its own MMKV instance, like `gym-picks-dismissed`: the keys are dynamic, and
 * nothing but the editor reads them.
 */
type SeenStorage = Pick<ReturnType<typeof createMMKV>, 'getBoolean' | 'set'>;

const STORAGE_ID = 'boardsesh-gym-picks-live-prompt-v1';

let storage: SeenStorage | null | undefined;

function getStorage(): SeenStorage | null {
  if (storage === undefined) {
    try {
      storage = createMMKV({ id: STORAGE_ID });
    } catch {
      // No native storage (a test, a broken install): the card can't be remembered, so it never shows.
      storage = null;
    }
  }
  return storage;
}

export function gymPicksLivePromptKey(gymUuid: string): string {
  return `gymPicksLivePromptSeen:${gymUuid}`;
}

/**
 * Claim the one showing of the card for this gym: true the first time, false
 * ever after. With no storage it answers false, so a phone that can't remember
 * the card is not shown it on every first pick.
 */
export function claimGymPicksLivePrompt(gymUuid: string): boolean {
  const store = getStorage();
  if (!store) {
    return false;
  }
  try {
    const key = gymPicksLivePromptKey(gymUuid);
    if (store.getBoolean(key) === true) {
      return false;
    }
    store.set(key, true);
    return true;
  } catch {
    return false;
  }
}

/** For tests: swap the storage handle. */
export function resetGymPicksLivePromptForTests(testStorage?: SeenStorage | null): void {
  storage = testStorage;
}
