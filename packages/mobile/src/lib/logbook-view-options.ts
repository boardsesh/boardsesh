import { useCallback, useSyncExternalStore } from 'react';
import { createMMKV } from 'react-native-mmkv';

// The Logbook's View options (epic #8761, verdict §2.5): what a session header
// and a tick row show. Show/hide only. Device-global like the other layout
// choices (the climb-row fields, the player's buttons): the same Logbook look
// on your own logbook and on anyone else's, so no sign-out cleanup.

export type LogbookViewOptions = {
  /** One row per climb, angle and mirror in a session, tries summed. */
  combineRepeats: boolean;
  /** Header: time range, duration, wall and board, top grade. */
  headerDetails: boolean;
  /** Header: workout, crew, likes and comments. */
  headerSocial: boolean;
  /** Header: the grade strip. */
  gradeStrip: boolean;
  /** Row: the time of each climb (the header already has the range). */
  tickTime: boolean;
  /** Row: a small picture of the videos on that log. Off asks the server nothing about them. */
  videos: boolean;
  /** Row: how many likes and comments that log has. */
  social: boolean;
};

export type LogbookViewOptionKey = keyof LogbookViewOptions;

export const DEFAULT_LOGBOOK_VIEW_OPTIONS: Readonly<LogbookViewOptions> = Object.freeze({
  combineRepeats: true,
  headerDetails: true,
  headerSocial: true,
  gradeStrip: false,
  tickTime: false,
  videos: true,
  social: true,
});

export const LOGBOOK_VIEW_OPTION_KEYS: readonly LogbookViewOptionKey[] = [
  'combineRepeats',
  'headerDetails',
  'headerSocial',
  'gradeStrip',
  'tickTime',
  'videos',
  'social',
];

type OptionsStorage = Pick<ReturnType<typeof createMMKV>, 'getBoolean' | 'set' | 'clearAll'>;

const STORAGE_ID = 'boardsesh-logbook-view-options-v1';

let storage: OptionsStorage | null | undefined;
let snapshot: LogbookViewOptions | null = null;
const listeners = new Set<() => void>();

function getStorage(): OptionsStorage | null {
  if (storage === undefined) {
    try {
      storage = createMMKV({ id: STORAGE_ID });
    } catch {
      // No native storage (a broken install): the defaults, for this launch.
      storage = null;
    }
  }
  return storage;
}

function readOptions(): LogbookViewOptions {
  const store = getStorage();
  const options = { ...DEFAULT_LOGBOOK_VIEW_OPTIONS };
  for (const key of LOGBOOK_VIEW_OPTION_KEYS) {
    try {
      const stored = store?.getBoolean(key);
      if (stored !== undefined) {
        options[key] = stored;
      }
    } catch {
      // Unreadable: keep the default.
    }
  }
  return options;
}

/** The saved options; one object until the next write, so it is safe as a hook snapshot. */
export function getLogbookViewOptions(): LogbookViewOptions {
  if (!snapshot) {
    snapshot = readOptions();
  }
  return snapshot;
}

export function setLogbookViewOption(key: LogbookViewOptionKey, value: boolean): void {
  try {
    getStorage()?.set(key, value);
  } catch {
    // Not kept past this launch.
  }
  snapshot = { ...getLogbookViewOptions(), [key]: value };
  for (const listener of listeners) {
    listener();
  }
}

/** Back to the defaults. */
export function resetLogbookViewOptions(): void {
  try {
    getStorage()?.clearAll();
  } catch {
    // Nothing to clear.
  }
  snapshot = { ...DEFAULT_LOGBOOK_VIEW_OPTIONS };
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getServerSnapshot(): LogbookViewOptions {
  return DEFAULT_LOGBOOK_VIEW_OPTIONS;
}

export function useLogbookViewOptions(): [LogbookViewOptions, (key: LogbookViewOptionKey, value: boolean) => void] {
  const options = useSyncExternalStore(subscribe, getLogbookViewOptions, getServerSnapshot);
  const setOption = useCallback((key: LogbookViewOptionKey, value: boolean) => setLogbookViewOption(key, value), []);
  return [options, setOption];
}

/** Test seam: bind the next read to this storage (or to none). */
export function resetLogbookViewOptionsForTests(testStorage?: OptionsStorage | null): void {
  storage = testStorage;
  snapshot = null;
}
