import { createIndexedDBStore, migrateFromLocalStorage } from './idb-helper';
import type { LogbookPreferences } from './logbook-preferences';
import type { GradeDisplayFormat } from './grade-colors';
import type { StoredGymFinderRecents } from './gym-finder-recents-db';

const STORE_NAME = 'preferences';

export type UserPreferenceKeyMap = {
  /** The visitor's deliberate marketing screenshot preview choice, across document navigation. */
  marketingPreviewPlatform: 'ios' | 'android';
  libraryTab: 'playlists' | 'logbook';
  logbookPreferences: LogbookPreferences;
  'swipeHint:climbListSeen': boolean;
  'swipeHint:queueBarSeen': boolean;
  'swipeHint:logbookSeen': boolean;
  /**
   * Queue-control-bar pivot Phase 3 first-run coachmark: pulses the lightbulb
   * in the Play View Drawer once, with the tooltip "Send to the wall."
   * Replaces the deleted `swipeHint:playViewSeen` peek animation (the bar's
   * role is now self-evident from its content + driver avatar).
   */
  'swipeHint:lightbulbSeen': boolean;
  /**
   * One-shot hint for wall-view drawer (group-session feedback fix). Shows a
   * "This is the wall. Close to browse." cue the first time a user opens the
   * drawer by tapping the bar body — testers were swiping at the locked
   * wall-view drawer and reading the silent no-op as a bug.
   */
  'swipeHint:wallViewSeen': boolean;
  /**
   * One-shot lightbulb pulse the first time a non-driver swipes inside a
   * party-mode drawer. The pivot doc speced this coachmark to teach the
   * "swipe previews, lightbulb broadcasts" model at the moment of
   * confusion (group-session feedback fix; the swipe falls through to
   * suggestions/search but the wall doesn't move, and users need a
   * pointer to the path that does).
   */
  'swipeHint:partyPreviewSeen': boolean;
  tickBarExpanded: boolean;
  'shakeToReport:dismissed': boolean;
  /**
   * One-shot dismissal for the signed-in "Find your gym" nudge on the homepage.
   * Set once a non-owner taps the card's dismiss control so it stays hidden on
   * future visits. The owner variant of the card is not dismissible.
   */
  'homeGymCard:dismissed': boolean;
  /**
   * The month (`YYYY-MM`, UTC) the visitor closed the homepage's support banner
   * in (`components/home/home-support-banner.tsx`). It stays closed for the
   * rest of that month and comes back on the 1st of the next.
   */
  'supportBanner:closedMonth': string;
  /**
   * The visitor reached the thank-you state on `/support?thanks=1`. The
   * homepage's support banner never shows again in this browser.
   */
  'supportBanner:supporter': boolean;
  lastUsedGrade: number;
  /**
   * A random UUID that a signed-out visitor's feature-flag requests bucket on,
   * so a percentage rollout stays put across page loads and across the consent
   * answer, and when it was minted (epoch ms; replaced after 13 months). Flags
   * only; never on a captured event. A bare UUID string is what preview builds
   * before the lifetime stored; it is replaced on read. See anonymous-flags-id.ts.
   */
  anonymousFlagsId: { id: string; createdAt: number } | string;
  /** The gym finder's Recent rows and the login that wrote them (`gym-finder-recents-db.ts`). */
  gymFinderRecents: StoredGymFinderRecents;
};

// Map of IDB preference keys to their legacy localStorage keys for one-time migration
const LEGACY_LOCALSTORAGE_KEYS: Record<string, string> = {
  climbListViewMode: 'climbListViewMode',
  'boardsesh:partyMode': 'boardsesh:partyMode',
};

// Preference keys that used to live in IndexedDB but were removed from
// UserPreferenceKeyMap. Their stored values would otherwise sit untouched
// in users' stores forever. Cleaned up once per page load on first DB
// access — `delete` is idempotent (no-op when the key isn't present).
const ORPHANED_PREFERENCE_KEYS = [
  // Removed when the queue-control-bar pivot dropped the play-view drawer
  // peek-animation hint in favour of the lightbulb coachmark (`swipeHint:lightbulbSeen`).
  'swipeHint:playViewSeen',
  // Persisted ESP32 emulator connections for the dev-only `/development` page,
  // deleted with that page in W-19 (#4437). Anyone who ran the emulator locally
  // still has a row for it, including their board serial numbers.
  'esp32Connections',
  // The saved light/dark choice. www renders one scheme now (dark), so the key
  // is dead. Note a stale `boardsesh:colorMode` may still sit in localStorage —
  // that was the pre-paint mirror, and nothing writes it any more. If a theme
  // choice ever comes back, it must NOT read that value: ignore it, don't seed
  // from it.
  'colorMode',
] as const;

const getDBRaw = createIndexedDBStore('boardsesh-user-preferences', STORE_NAME);

let orphanCleanupPromise: Promise<void> | null = null;
const getDB: typeof getDBRaw = async () => {
  const db = await getDBRaw();
  if (db && !orphanCleanupPromise) {
    orphanCleanupPromise = (async () => {
      for (const key of ORPHANED_PREFERENCE_KEYS) {
        try {
          await db.delete(STORE_NAME, key);
        } catch {
          // Idempotent cleanup — swallow per-key failures so one missing/
          // locked key can't block legitimate preference reads.
        }
      }
    })();
  }
  return db;
};

/**
 * Get a preference value from IndexedDB.
 */
export const getPreference = async <T = unknown, K extends string = string>(
  key: K,
): Promise<(K extends keyof UserPreferenceKeyMap ? UserPreferenceKeyMap[K] : T) | null> => {
  try {
    const db = await getDB();
    if (!db) {
      return null;
    }
    const value = await db.get(STORE_NAME, key);
    if (value !== undefined) {
      return value as K extends keyof UserPreferenceKeyMap ? UserPreferenceKeyMap[K] : T;
    }

    // Attempt one-time migration from localStorage
    const legacyKey = LEGACY_LOCALSTORAGE_KEYS[key];
    if (legacyKey) {
      let migrated = false;
      let migratedValue: T | null = null;
      await migrateFromLocalStorage<T>(legacyKey, async (val) => {
        await db.put(STORE_NAME, val, key);
        migratedValue = val;
        migrated = true;
      });
      if (migrated) {
        return migratedValue as K extends keyof UserPreferenceKeyMap ? UserPreferenceKeyMap[K] : T;
      }
    }

    return null;
  } catch (error) {
    console.error('Failed to get preference:', error);
    return null;
  }
};

/**
 * Save a preference value to IndexedDB.
 */
export const setPreference = async <K extends string>(
  key: K,
  value: K extends keyof UserPreferenceKeyMap ? UserPreferenceKeyMap[K] : unknown,
): Promise<void> => {
  try {
    const db = await getDB();
    if (!db) {
      return;
    }
    await db.put(STORE_NAME, value, key);
  } catch (error) {
    console.error('Failed to save preference:', error);
  }
};

/**
 * Remove a preference from IndexedDB.
 */
export const removePreference = async (key: string): Promise<void> => {
  try {
    const db = await getDB();
    if (!db) {
      return;
    }
    await db.delete(STORE_NAME, key);
  } catch (error) {
    console.error('Failed to remove preference:', error);
  }
};

/**
 * Get the "always tick in app" preference.
 */
export const getAlwaysTickInApp = async (): Promise<boolean> => {
  const value = await getPreference<boolean>('alwaysTickInApp');
  return value === true;
};

/**
 * Set the "always tick in app" preference.
 */
export const setAlwaysTickInApp = async (enabled: boolean): Promise<void> => {
  await setPreference('alwaysTickInApp', enabled);
};

export type { GradeDisplayFormat } from './grade-colors';
// Re-export so existing consumers don't break.
// The canonical definition lives in grade-colors.ts.

/**
 * Get the grade display format the climber picked, or null when they never
 * picked one (the caller then falls back to the locale's default).
 */
export const getGradeDisplayFormat = async (): Promise<GradeDisplayFormat | null> => {
  const value = await getPreference<GradeDisplayFormat>('gradeDisplayFormat');
  if (value === 'font' || value === 'v-grade') {
    return value;
  }
  return null;
};

/**
 * Set the grade display format preference.
 */
export const setGradeDisplayFormat = async (format: GradeDisplayFormat): Promise<void> => {
  await setPreference('gradeDisplayFormat', format);
};

/**
 * Get the last grade the user picked in any grade picker (filter min/max,
 * logbook min/max, playlist target). Used to focus the picker on a familiar
 * grade when it mounts unselected.
 */
export const getLastUsedGrade = async (): Promise<number | undefined> => {
  const value = await getPreference<number>('lastUsedGrade');
  return typeof value === 'number' ? value : undefined;
};

/**
 * Remember the last grade the user picked across grade-picker call sites.
 */
export const setLastUsedGrade = async (difficultyId: number): Promise<void> => {
  await setPreference('lastUsedGrade', difficultyId);
};
