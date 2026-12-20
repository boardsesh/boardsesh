// A search another screen asks the Climbs tab to open with: the Profile's
// benchmark grades open "my unsent V5 benchmarks". The Climbs tab owns its
// search (`ClimbSearchProvider`) and restores the climber's last one, so a
// screen outside it cannot set filters directly. It leaves one intent here,
// switches the board, and navigates; the tab applies the intent once the board
// it names is active, after its own restore, so the restore never overwrites
// it. In memory and short-lived: a cold start or a tap a minute ago opens the
// last search as usual.
import type { ClimbBoardFilterState } from '@boardsesh/climb-filters';
import type { ClimbFilters } from './climb-filter-types';

const INTENT_LIFETIME_MS = 60_000;

export type ClimbSearchIntent = {
  /** The board the search is for. The tab applies it only once this board and layout are active. */
  boardType: string;
  layoutId: number;
  filters: ClimbFilters;
  boardFilters: ClimbBoardFilterState;
};

type PendingIntent = ClimbSearchIntent & { expiresAt: number };

let pending: PendingIntent | null = null;
let version = 0;
const listeners = new Set<() => void>();

function notify(): void {
  version += 1;
  for (const listener of listeners) {
    listener();
  }
}

/** Leaves the search for the Climbs tab to open, replacing any intent not yet applied. */
export function setClimbSearchIntent(intent: ClimbSearchIntent, now: number = Date.now()): void {
  pending = { ...intent, expiresAt: now + INTENT_LIFETIME_MS };
  notify();
}

/**
 * Takes the intent when it is for this board and still fresh, and clears it, so it applies once.
 * An intent for another board stays: the board switch it waits for may not have landed yet.
 */
export function takeClimbSearchIntent(
  board: { boardName: string; layoutId: number },
  now: number = Date.now(),
): ClimbSearchIntent | null {
  if (!pending) {
    return null;
  }
  if (now >= pending.expiresAt) {
    pending = null;
    return null;
  }
  if (pending.boardType !== board.boardName || pending.layoutId !== board.layoutId) {
    return null;
  }
  const intent: ClimbSearchIntent = {
    boardType: pending.boardType,
    layoutId: pending.layoutId,
    filters: pending.filters,
    boardFilters: pending.boardFilters,
  };
  pending = null;
  return intent;
}

/** For `useSyncExternalStore`: a mounted Climbs tab re-checks when a new intent arrives. */
export function subscribeToClimbSearchIntent(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getClimbSearchIntentVersion(): number {
  return version;
}

/** Tests only. */
export function resetClimbSearchIntentForTests(): void {
  pending = null;
  version = 0;
  listeners.clear();
}
