import { createMMKV } from 'react-native-mmkv';

/**
 * How many saves made with the small bookmark on someone's climb have been
 * answered with a toast on this phone. The first few name the list and lead to
 * it. After that the filled bookmark says enough, and a toast for each climb of
 * a long session would only cover the rows.
 */
type CountStorage = Pick<ReturnType<typeof createMMKV>, 'getNumber' | 'set'>;

const STORAGE_ID = 'boardsesh-climb-later-v1';
const SHOWN_KEY = 'bookmarkToastsShown';
const TOASTS_PER_PHONE = 3;

let storage: CountStorage | null | undefined;
/** Holds the count where nothing can be stored, so the toasts still end. */
let shownThisRun = 0;

function getStorage(): CountStorage | null {
  if (storage === undefined) {
    try {
      storage = createMMKV({ id: STORAGE_ID });
    } catch {
      storage = null;
    }
  }
  return storage;
}

/** Whether this save gets a toast. Counts it when it does. */
export function takeBookmarkToast(): boolean {
  try {
    shownThisRun = Math.max(shownThisRun, getStorage()?.getNumber(SHOWN_KEY) ?? 0);
    if (shownThisRun >= TOASTS_PER_PHONE) {
      return false;
    }
    shownThisRun += 1;
    getStorage()?.set(SHOWN_KEY, shownThisRun);
  } catch {
    // The count for this run was already raised.
  }
  return true;
}

/** For tests: swap the storage handle and forget the count. */
export function resetBookmarkToastsForTests(testStorage?: CountStorage | null): void {
  storage = testStorage;
  shownThisRun = 0;
}
