// The gym map's Recent rows: the last gyms and towns picked from its search
// field, newest first. Kept on this device only (AsyncStorage through the
// preference store, like the playlist recents), never sent anywhere, and
// forgotten at sign-out (`clearAccountScopedCaches`): a recent can be your own
// home wall's name.

import { useEffect, useSyncExternalStore } from 'react';
import { getPreference, removePreference, setPreference } from '../preference-store';

export type GymSearchRecent =
  | { kind: 'gym'; slug: string; name: string }
  | { kind: 'place'; label: string; lat: number; lng: number };

export const GYM_SEARCH_RECENTS_KEY = 'boardsesh:gym-finder-recents';
/** Verdict §2.3: five on the device. */
export const MAX_GYM_SEARCH_RECENTS = 5;

const NO_RECENTS: readonly GymSearchRecent[] = [];

/** One entry per gym, and one per town label. */
export function gymSearchRecentKey(recent: GymSearchRecent): string {
  return recent.kind === 'gym' ? `gym:${recent.slug}` : `place:${recent.label.toLowerCase()}`;
}

function isGymSearchRecent(value: unknown): value is GymSearchRecent {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  const entry = value as Record<string, unknown>;
  if (entry.kind === 'gym') {
    return typeof entry.slug === 'string' && typeof entry.name === 'string';
  }
  return (
    entry.kind === 'place' &&
    typeof entry.label === 'string' &&
    Number.isFinite(entry.lat) &&
    Number.isFinite(entry.lng)
  );
}

let recents: readonly GymSearchRecent[] = NO_RECENTS;
let loading: Promise<void> | null = null;
// Bumped by a clear, so a read or write that started before it lands nowhere.
let accountEpoch = 0;
const listeners = new Set<() => void>();

function publish(next: readonly GymSearchRecent[]): void {
  recents = next;
  for (const listener of listeners) {
    listener();
  }
}

/** Reads the stored list once per launch; later calls share that read. */
export function loadGymSearchRecents(): Promise<void> {
  const epoch = accountEpoch;
  loading ??= getPreference<unknown>(GYM_SEARCH_RECENTS_KEY)
    .then((stored) => {
      if (epoch === accountEpoch && Array.isArray(stored)) {
        publish(stored.filter(isGymSearchRecent).slice(0, MAX_GYM_SEARCH_RECENTS));
      }
    })
    .catch(() => undefined);
  return loading;
}

/** Puts a pick first, dropping its older copy and anything past five. Best effort, like the playlist recents. */
export async function recordGymSearchRecent(recent: GymSearchRecent): Promise<void> {
  const epoch = accountEpoch;
  await loadGymSearchRecents();
  if (epoch !== accountEpoch) {
    return;
  }
  const key = gymSearchRecentKey(recent);
  const next = [recent, ...recents.filter((entry) => gymSearchRecentKey(entry) !== key)].slice(
    0,
    MAX_GYM_SEARCH_RECENTS,
  );
  publish(next);
  try {
    await setPreference(GYM_SEARCH_RECENTS_KEY, next);
  } catch {
    // The list still shows for this launch.
  }
}

/** Forgets every recent, on screen and on the device. */
export function clearGymSearchRecents(): void {
  accountEpoch += 1;
  loading = Promise.resolve();
  publish(NO_RECENTS);
  removePreference(GYM_SEARCH_RECENTS_KEY).catch(() => undefined);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const currentRecents = () => recents;

export function useGymSearchRecents(): readonly GymSearchRecent[] {
  useEffect(() => {
    void loadGymSearchRecents();
  }, []);
  return useSyncExternalStore(subscribe, currentRecents, currentRecents);
}

export function resetGymSearchRecentsForTests(): void {
  recents = NO_RECENTS;
  loading = null;
  listeners.clear();
}
