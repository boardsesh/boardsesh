import type { ProfileSummaryData } from '@boardsesh/graphql/operations';
import { createMMKV } from 'react-native-mmkv';
import { isReadableProfileSummary } from './adapter';

// The one Profile summary kept across launches: the signed-in climber's own,
// for the default scope (this month, every board), so the Profile tab opens
// with their numbers on a plane. Every other scope and every other climber's
// profile is network only and shows the offline placard without signal.
//
// The auth-scoping contract (docs/data/offline-reads.md): the record carries
// the account id it was fetched for and is served only to that account, in the
// same time zone, for 24 hours, and only while this build can still draw it (a
// bundle on either side of an OTA may have written another shape under the same
// version). Anything else is deleted on read. Sign-out and
// every account change delete it through `clearPersistedUserStores`, and a
// signed-out cold start runs that clear too, so no blob outlives its owner.

type CacheStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set' | 'remove'>;

const STORAGE_ID = 'boardsesh-profile-summary-v1';
const ENTRY_KEY = 'ownDefaultScope';
const RECORD_VERSION = 1;

export const PROFILE_SUMMARY_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** The persisted-cache budget per entry. Counted in UTF-16 units, which a summary's ASCII fills one byte each. */
export const PROFILE_SUMMARY_CACHE_MAX_LENGTH = 64 * 1024;

type CacheRecord = {
  version: typeof RECORD_VERSION;
  userId: string;
  timeZone: string;
  savedAt: number;
  data: ProfileSummaryData;
};

export type CachedProfileSummary = { data: ProfileSummaryData; savedAt: number };

let storage: CacheStorage | null | undefined;

function getStorage(): CacheStorage | null {
  if (storage === undefined) {
    try {
      storage = createMMKV({ id: STORAGE_ID });
    } catch {
      // No native storage (a broken install): the Profile is network only.
      storage = null;
    }
  }
  return storage;
}

function isCacheRecord(value: unknown): value is CacheRecord {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Partial<CacheRecord>;
  return (
    record.version === RECORD_VERSION &&
    typeof record.userId === 'string' &&
    typeof record.timeZone === 'string' &&
    typeof record.savedAt === 'number' &&
    isReadableProfileSummary(record.data)
  );
}

function removeEntry(store: CacheStorage): void {
  try {
    store.remove(ENTRY_KEY);
  } catch {
    // Nothing else to do: a read that cannot validate the entry serves nothing.
  }
}

/**
 * The owner's default-scope summary, when it belongs to `userId`, was read in `timeZone`, is under
 * a day old and is a shape this build can draw.
 */
export function readCachedProfileSummary({
  userId,
  timeZone,
  now,
}: {
  userId: string;
  timeZone: string;
  now: number;
}): CachedProfileSummary | null {
  const store = getStorage();
  if (!store) {
    return null;
  }
  let raw: string | undefined;
  try {
    raw = store.getString(ENTRY_KEY);
  } catch {
    return null;
  }
  if (raw === undefined) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  const record = isCacheRecord(parsed) ? parsed : null;
  const age = record ? now - record.savedAt : Number.NaN;
  if (
    !record ||
    record.userId !== userId ||
    record.timeZone !== timeZone ||
    !(age >= 0 && age < PROFILE_SUMMARY_CACHE_MAX_AGE_MS)
  ) {
    removeEntry(store);
    return null;
  }
  return { data: record.data, savedAt: record.savedAt };
}

/** Keep the owner's default-scope summary. An entry over the budget is not kept, and drops the old one. */
export function writeCachedProfileSummary({
  userId,
  timeZone,
  data,
  now,
}: {
  userId: string;
  timeZone: string;
  data: ProfileSummaryData;
  now: number;
}): void {
  const store = getStorage();
  if (!store) {
    return;
  }
  const record: CacheRecord = { version: RECORD_VERSION, userId, timeZone, savedAt: now, data };
  const serialised = JSON.stringify(record);
  if (serialised.length > PROFILE_SUMMARY_CACHE_MAX_LENGTH) {
    removeEntry(store);
    return;
  }
  try {
    store.set(ENTRY_KEY, serialised);
  } catch {
    removeEntry(store);
  }
}

/** Delete the kept summary. Called at every account boundary. */
export function clearProfileSummaryCache(): void {
  const store = getStorage();
  if (store) {
    removeEntry(store);
  }
}

/** Test seam: forget the bound storage so the next call binds again. */
export function resetProfileSummaryCacheForTests(): void {
  storage = undefined;
}
