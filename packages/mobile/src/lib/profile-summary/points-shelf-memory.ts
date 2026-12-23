import { createMMKV } from 'react-native-mmkv';

// Three yes-or-no answers the Profile's Points shelf (#8409) keeps between
// launches on this phone. Whether the last standing it read had points: a cold
// open then holds the shelf's place with a still placeholder while the first
// read runs, so the late answer does not push Benchmarks and the shelves below
// it down. A climber whose last answer was null (the server flag is off for
// them) keeps drawing nothing until a standing arrives. And whether the account
// was private when it last read your settings, so the placeholder carries the
// "Only you see this" caption before the settings answer and the caption does
// not arrive a line late. Privacy settings are not kept across a cold start.
// And whether the last standing said other climbers' profiles show your rung
// (`shownOnProfile`), so a public account's placeholder carries "Shown on your
// profile" before the standing answers, for the same reason.
// Never the points: the standing itself stays network only
// (docs/data/offline-reads.md, Bucket 3). Per account, like the flag: every
// account boundary forgets all three (`clearAccountScopedCaches`).

type MemoryStorage = Pick<ReturnType<typeof createMMKV>, 'getBoolean' | 'set' | 'remove'>;

const STORAGE_ID = 'boardsesh-points-shelf-memory-v1';
const HAD_STANDING_KEY = 'hadStanding';
const WAS_PRIVATE_KEY = 'wasPrivate';
const WAS_SHOWN_ON_PROFILE_KEY = 'wasShownOnProfile';

let storage: MemoryStorage | null | undefined;

function getStorage(): MemoryStorage | null {
  if (storage === undefined) {
    try {
      storage = createMMKV({ id: STORAGE_ID });
    } catch {
      // No native storage (a broken install): the shelf draws only on its answer.
      storage = null;
    }
  }
  return storage;
}

function readKept(key: string): boolean {
  try {
    return getStorage()?.getBoolean(key) === true;
  } catch {
    return false;
  }
}

function keep(key: string, answer: boolean): void {
  try {
    getStorage()?.set(key, answer);
  } catch {
    // Not kept: the next cold open draws the shelf on its answers alone.
  }
}

/** True when the last standing read on this phone had points to show; false when none was kept. */
export function readPointsShelfHadStanding(): boolean {
  return readKept(HAD_STANDING_KEY);
}

export function rememberPointsShelfHadStanding(hadStanding: boolean): void {
  keep(HAD_STANDING_KEY, hadStanding);
}

/** True when the last privacy settings read on this phone said the account is private; false when none was kept. */
export function readPointsShelfWasPrivate(): boolean {
  return readKept(WAS_PRIVATE_KEY);
}

export function rememberPointsShelfWasPrivate(wasPrivate: boolean): void {
  keep(WAS_PRIVATE_KEY, wasPrivate);
}

/** True when the last standing read on this phone said other climbers' profiles show your rung; false when none was kept. */
export function readPointsShelfWasShownOnProfile(): boolean {
  return readKept(WAS_SHOWN_ON_PROFILE_KEY);
}

export function rememberPointsShelfWasShownOnProfile(wasShownOnProfile: boolean): void {
  keep(WAS_SHOWN_ON_PROFILE_KEY, wasShownOnProfile);
}

/** Forget every kept answer. Called at every account boundary. */
export function clearPointsShelfMemory(): void {
  try {
    const memory = getStorage();
    memory?.remove(HAD_STANDING_KEY);
    memory?.remove(WAS_PRIVATE_KEY);
    memory?.remove(WAS_SHOWN_ON_PROFILE_KEY);
  } catch {
    // Nothing to forget.
  }
}

/** Test seam: bind the next read to this storage (or to none). */
export function resetPointsShelfMemoryForTests(testStorage?: MemoryStorage | null): void {
  storage = testStorage;
}
