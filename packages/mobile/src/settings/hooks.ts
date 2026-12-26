import { useCallback, useSyncExternalStore } from 'react';
import { createMMKV } from 'react-native-mmkv';
import type { AppSettings, SettingsKey } from './types';
import { DEFAULT_SETTINGS } from './defaults';
import { migrateAutoDisconnect, migrateLightAutomatically, migrateLikedListSort } from './migrations';

const storage = createMMKV({ id: 'boardsesh-settings' });

export type SettingsChange = { kind: 'setting'; key: SettingsKey } | { kind: 'reset' };
const listeners = new Set<(change: SettingsChange) => void>();
let cachedSettings: AppSettings | null = null;
// Per-key snapshot cache for useSyncExternalStore. getSnapshot must return a
// REFERENCE-STABLE value between writes: re-parsing JSON per call hands React a
// fresh array/object every time, which reads as "store changed on every
// commit" and loops render → forceStoreRerender until the update-depth crash.
// All writes go through writeSetting/resetAllSettings, so clearing on
// emitChange keeps this coherent.
const snapshotCache = new Map<SettingsKey, unknown>();

function emitChange(change: SettingsChange) {
  cachedSettings = null;
  snapshotCache.clear();
  for (const listener of listeners) {
    listener(change);
  }
}

function subscribe(callback: (change: SettingsChange) => void): () => void {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

/**
 * The same change signal `useSetting` rides, for code that is not a React
 * component — the connectivity store's binding, which has to notice an offline
 * mode written from anywhere and cannot see a hook.
 *
 * Fires after every `setSetting` and after `resetAllSettings`. A reset is explicit
 * even when the storage was already empty, so stores retaining an unsaved choice
 * in memory can distinguish it from an unrelated setting write.
 */
export function subscribeSettings(listener: (change: SettingsChange) => void): () => void {
  return subscribe(listener);
}

function readSetting<K extends SettingsKey>(key: K): AppSettings[K] {
  const raw = storage.getString(key);
  if (raw === undefined) {
    return DEFAULT_SETTINGS[key];
  }

  try {
    return JSON.parse(raw) as AppSettings[K];
  } catch {
    return DEFAULT_SETTINGS[key];
  }
}

function readSettingSnapshot<K extends SettingsKey>(key: K): AppSettings[K] {
  if (snapshotCache.has(key)) {
    return snapshotCache.get(key) as AppSettings[K];
  }
  const value = readSetting(key);
  snapshotCache.set(key, value);
  return value;
}

function writeSetting<K extends SettingsKey>(key: K, value: AppSettings[K]): void {
  storage.set(key, JSON.stringify(value));
  emitChange({ kind: 'setting', key });
}

export function getSetting<K extends SettingsKey>(key: K): AppSettings[K] {
  return readSetting(key);
}

/** Presence is distinct from a stored default such as `null`, including during migrations. */
export function hasSetting(key: SettingsKey): boolean {
  return storage.getString(key) !== undefined;
}

export function setSetting<K extends SettingsKey>(key: K, value: AppSettings[K]): void {
  writeSetting(key, value);
}

/** Restore one preference to its default without persisting today's default. */
export function resetSetting(key: SettingsKey): void {
  storage.remove(key);
  emitChange({ kind: 'setting', key });
}

export function getAllSettings(): AppSettings {
  if (cachedSettings) {
    return cachedSettings;
  }

  const settings = { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(DEFAULT_SETTINGS) as SettingsKey[]) {
    settings[key] = readSetting(key) as never;
  }
  cachedSettings = settings;
  return settings;
}

export function resetAllSettings(): void {
  storage.clearAll();
  emitChange({ kind: 'reset' });
}

export function useSetting<K extends SettingsKey>(key: K): [AppSettings[K], (value: AppSettings[K]) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => readSettingSnapshot(key),
    () => DEFAULT_SETTINGS[key],
  );

  const setValue = useCallback(
    (newValue: AppSettings[K]) => {
      writeSetting(key, newValue);
    },
    [key],
  );

  return [value, setValue];
}

export function useSettings(): AppSettings {
  return useSyncExternalStore(subscribe, getAllSettings, () => DEFAULT_SETTINGS);
}

/** A stored key's parsed value, retired keys included, or undefined when absent or unreadable. */
function readStoredValue(key: string): unknown {
  const raw = storage.getString(key);
  if (raw === undefined) {
    return undefined;
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

// One-time carries from retired settings, before any screen reads a setting.
// A store that can't be read or written leaves the defaults in place.
try {
  migrateAutoDisconnect({ read: readStoredValue, has: hasSetting, set: writeSetting });
} catch {
  // The new defaults stay usable if the old keys can't be read.
}
try {
  migrateLightAutomatically({ read: readStoredValue, has: hasSetting, set: writeSetting });
} catch {
  // Always drive the wall stays off if the old switches can't be read.
}
try {
  migrateLikedListSort({ read: readStoredValue, has: hasSetting, set: writeSetting });
} catch {
  // Climb later opens on its own order if the old sort can't be read.
}
