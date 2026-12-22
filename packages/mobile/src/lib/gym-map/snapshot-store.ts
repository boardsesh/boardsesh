import { createMMKV } from 'react-native-mmkv';

/**
 * The last gym map snapshot this device downloaded (`/gyms/map/v1.json`,
 * docs/data/gym-map-snapshot.md), kept so the map opens with pins at once,
 * offline included, and so the next fetch can send its ETag and get a 304.
 *
 * Public data only: every gym in it is public and listed, with no people in
 * it, so it is not scoped to an account and sign-out leaves it alone. The raw
 * text is kept, not the decoded rows: decoding is cheap (spike 4: under 35 ms
 * for 3,500 gyms) and the text is what the ETag names.
 */
export type StoredGymSnapshot = {
  text: string;
  etag: string | null;
  /** When this device last heard the file was current (a 200 or a 304), ms since the epoch. */
  fetchedAt: number;
};

type SnapshotStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'getNumber' | 'set' | 'remove'>;

const STORAGE_ID = 'boardsesh-gym-map-snapshot-v1';
const TEXT_KEY = 'text';
const ETAG_KEY = 'etag';
const FETCHED_AT_KEY = 'fetchedAt';

let storage: SnapshotStorage | null | undefined;

function getStorage(): SnapshotStorage | null {
  if (storage === undefined) {
    try {
      storage = createMMKV({ id: STORAGE_ID });
    } catch {
      // No native storage (a test, a broken install): the map fetches every open.
      storage = null;
    }
  }
  return storage;
}

/** For tests: swap the backing store. */
export function setGymSnapshotStorageForTests(next: SnapshotStorage | null): void {
  storage = next;
}

export function readStoredGymSnapshot(): StoredGymSnapshot | null {
  try {
    const store = getStorage();
    const text = store?.getString(TEXT_KEY);
    if (!store || !text) {
      return null;
    }
    return { text, etag: store.getString(ETAG_KEY) ?? null, fetchedAt: store.getNumber(FETCHED_AT_KEY) ?? 0 };
  } catch {
    return null;
  }
}

/** The stored file's ETag, without reading its text. */
export function readStoredGymSnapshotEtag(): string | null {
  try {
    return getStorage()?.getString(ETAG_KEY) ?? null;
  } catch {
    return null;
  }
}

/** When the stored file was last confirmed current, without reading its text. 0 when there is none. */
export function readStoredGymSnapshotFetchedAt(): number {
  try {
    return getStorage()?.getNumber(FETCHED_AT_KEY) ?? 0;
  } catch {
    return 0;
  }
}

export function writeStoredGymSnapshot(snapshot: StoredGymSnapshot): void {
  const store = getStorage();
  if (!store) {
    return;
  }
  try {
    store.set(TEXT_KEY, snapshot.text);
    if (snapshot.etag) {
      store.set(ETAG_KEY, snapshot.etag);
    } else {
      store.remove(ETAG_KEY);
    }
    store.set(FETCHED_AT_KEY, snapshot.fetchedAt);
  } catch {
    // A full disk keeps the old copy; the in-memory one still serves this visit.
  }
}

/** A 304: the stored text is still the current file. */
export function touchStoredGymSnapshot(fetchedAt: number): void {
  try {
    getStorage()?.set(FETCHED_AT_KEY, fetchedAt);
  } catch {
    // Harmless: the next open revalidates a little sooner.
  }
}
