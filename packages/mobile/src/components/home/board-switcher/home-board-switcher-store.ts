import { useSyncExternalStore } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';

/**
 * Whether Home's board sheet is up, and the board it was opened from.
 *
 * A module store, because the pill that opens it can sit in UIKit's title view,
 * which no context from the Home screen reaches.
 */
export type HomeBoardSwitcherState =
  | { phase: 'closed'; anchor: null }
  /** `closing` lasts until the sheet has slid away. */
  | { phase: 'open' | 'closing'; anchor: UserBoard };

const CLOSED = { phase: 'closed', anchor: null } as const;
let current: HomeBoardSwitcherState = CLOSED as HomeBoardSwitcherState;
const listeners = new Set<() => void>();

function set(next: HomeBoardSwitcherState): void {
  current = next;
  for (const listener of listeners) {
    listener();
  }
}

/** `anchor` is the board the sheet opens on. Its gym is the first row, also while a pick closes the sheet. */
export function openHomeBoardSwitcher(anchor: UserBoard): void {
  set({ phase: 'open', anchor });
}

export function closeHomeBoardSwitcher(): void {
  if (current.phase === 'open') {
    set({ phase: 'closing', anchor: current.anchor });
  }
}

/** The sheet is off screen. False when it was opened again on its way out, so it stays. */
export function settleHomeBoardSwitcher(): boolean {
  if (current.phase === 'open') {
    return false;
  }
  if (current.phase === 'closing') {
    set(CLOSED);
  }
  return true;
}

/** Its screen is gone, and the sheet with it. */
export function resetHomeBoardSwitcher(): void {
  if (current.phase !== 'closed') {
    set(CLOSED);
  }
}

export function getHomeBoardSwitcher(): HomeBoardSwitcherState {
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useHomeBoardSwitcherState(): HomeBoardSwitcherState {
  return useSyncExternalStore(subscribe, getHomeBoardSwitcher, getHomeBoardSwitcher);
}
