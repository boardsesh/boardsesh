import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { getPreference, setPreference } from '../preference-store';

// Which comp lead-up capsules the climber hid (epic #8916, slice 7). One key per
// comp and stage (`compLeadUpDismissKey`), so hiding the week-out capsule still
// lets the comp-day one show. Kept on the phone only; the newest few are enough.

const STORAGE_KEY = 'compLeadUpHidden.v1';
const KEPT = 20;

let hidden: readonly string[] = [];
/** Storage answered, or failed to: either way the capsule may show. */
let settled = false;
let loadedFromStorage = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function load(): Promise<void> {
  if (loadedFromStorage) {
    return Promise.resolve();
  }
  loading ??= getPreference<string[]>(STORAGE_KEY)
    .then((stored) => {
      const kept = Array.isArray(stored) ? stored.filter((key) => typeof key === 'string') : [];
      // Hides made while storage was unreadable stay hidden.
      hidden = [...kept.filter((key) => !hidden.includes(key)), ...hidden].slice(-KEPT);
      loadedFromStorage = true;
      settled = true;
      emit();
    })
    .catch(() => {
      // Unreadable before first unlock: show the capsule and try again next mount.
      loading = null;
      settled = true;
      emit();
    });
  return loading;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Hides the capsule for this comp and stage, on this phone. */
export function hideCompLeadUp(dismissKey: string): void {
  if (hidden.includes(dismissKey)) {
    return;
  }
  hidden = [...hidden, dismissKey].slice(-KEPT);
  emit();
  setPreference(STORAGE_KEY, hidden).catch(() => {});
}

/** Tests only. */
export function resetCompLeadUpDismissals(): void {
  hidden = [];
  settled = false;
  loadedFromStorage = false;
  loading = null;
  emit();
}

/**
 * Whether the climber hid this capsule. Reads as hidden until storage has
 * loaded, so a hidden capsule never flashes in for a frame.
 */
export function useCompLeadUpHidden(dismissKey: string | null): { hidden: boolean; hide: () => void } {
  useEffect(() => {
    void load();
  }, []);
  const isHidden = useSyncExternalStore(
    subscribe,
    () => !settled || (dismissKey !== null && hidden.includes(dismissKey)),
    () => true,
  );
  const hide = useCallback(() => {
    if (dismissKey !== null) {
      hideCompLeadUp(dismissKey);
    }
  }, [dismissKey]);
  return { hidden: isHidden, hide };
}
