import { createMMKV } from 'react-native-mmkv';

// Whether the Profile's Points shelf (#8409) had a standing to draw the last
// time it read one on this phone. A cold open then holds the shelf's place with
// a still placeholder while the first read runs, so the late answer does not
// push Benchmarks and the shelves below it down. A climber whose last answer
// was null (the server flag is off for them) keeps drawing nothing until a
// standing arrives. Only this yes or no is kept, never the points: the standing
// itself stays network only (docs/data/offline-reads.md, Bucket 3).
// Per account, like the flag: every account boundary forgets it
// (`clearAccountScopedCaches`).

type MemoryStorage = Pick<ReturnType<typeof createMMKV>, 'getBoolean' | 'set' | 'remove'>;

const STORAGE_ID = 'boardsesh-points-shelf-memory-v1';
const HAD_STANDING_KEY = 'hadStanding';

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

/** True when the last standing read on this phone had points to show; false when none was kept. */
export function readPointsShelfHadStanding(): boolean {
  try {
    return getStorage()?.getBoolean(HAD_STANDING_KEY) === true;
  } catch {
    return false;
  }
}

export function rememberPointsShelfHadStanding(hadStanding: boolean): void {
  try {
    getStorage()?.set(HAD_STANDING_KEY, hadStanding);
  } catch {
    // Not kept: the next cold open draws the shelf on its answer, with no placeholder.
  }
}

/** Forget the kept answer. Called at every account boundary. */
export function clearPointsShelfMemory(): void {
  try {
    getStorage()?.remove(HAD_STANDING_KEY);
  } catch {
    // Nothing to forget.
  }
}

/** Test seam: bind the next read to this storage (or to none). */
export function resetPointsShelfMemoryForTests(testStorage?: MemoryStorage | null): void {
  storage = testStorage;
}
