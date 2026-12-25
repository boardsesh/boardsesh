import { createMMKV } from 'react-native-mmkv';

/**
 * How many saves made with the small bookmark on someone's climb have been
 * answered with a toast on this phone. The first few name the list and lead to
 * it. After that the filled bookmark says enough, and a toast for each climb of
 * a long session would only cover the rows. A save that is lost has taught
 * nobody anything, so it counts for nothing.
 */
type CountStorage = Pick<ReturnType<typeof createMMKV>, 'getNumber' | 'set'>;

const STORAGE_ID = 'boardsesh-climb-later-v1';
const SHOWN_KEY = 'bookmarkToastsShown';
const TOASTS_PER_PHONE = 3;

let storage: CountStorage | null | undefined;
/** Holds the count where nothing can be stored, so the toasts still end. */
let shownThisRun = 0;
/** Toasts on screen for saves that are not safe yet, so quick taps do not get more than three. */
let waiting = 0;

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

function countShown(change: 1 | -1): void {
  shownThisRun += change;
  try {
    getStorage()?.set(SHOWN_KEY, shownThisRun);
  } catch {
    // The count for this run has changed.
  }
}

export type BookmarkToast = {
  /** The save is safe: the toast is used up. */
  count: () => void;
  /** The save was lost, now or after it was counted: the next save gets the toast. */
  giveBack: () => void;
};

/** The toast for this save, or null when it gets none. Held for it until one of the two is called. */
export function takeBookmarkToast(): BookmarkToast | null {
  try {
    shownThisRun = Math.max(shownThisRun, getStorage()?.getNumber(SHOWN_KEY) ?? 0);
  } catch {
    // The count for this run is all there is.
  }
  if (shownThisRun + waiting >= TOASTS_PER_PHONE) {
    return null;
  }
  waiting += 1;
  let state: 'waiting' | 'counted' | 'given back' = 'waiting';
  return {
    count: () => {
      if (state === 'waiting') {
        state = 'counted';
        waiting -= 1;
        countShown(1);
      }
    },
    giveBack: () => {
      if (state === 'waiting') {
        waiting -= 1;
      } else if (state === 'counted') {
        countShown(-1);
      }
      state = 'given back';
    },
  };
}

/** For tests: swap the storage handle and forget the count. */
export function resetBookmarkToastsForTests(testStorage?: CountStorage | null): void {
  storage = testStorage;
  shownThisRun = 0;
  waiting = 0;
}
