import { useSyncExternalStore } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { ArrivalAskHost } from '../../../lib/gym-arrival/arrival-actions';
import type { Arrival } from '../../../lib/gym-arrival/arrival-store';

/**
 * The app opened the sheet, to ask which of these boards the climber is standing
 * at (docs/product/gym-arrival.md). They lead it, under the name of their gym.
 */
export type SwitcherQuestion = {
  arrival: Exclude<Arrival, { outcome: 'switch' }>;
  /** The screen that draws the sheet. They were on the way to Climbs, or are there. */
  host: ArrivalAskHost;
};

/**
 * Whether Home's board sheet is up, and the board it was opened from.
 *
 * A module store, because the pill that opens it can sit in UIKit's title view,
 * which no context from the Home screen reaches.
 */
export type HomeBoardSwitcherState =
  | { phase: 'closed'; anchor: null; question: null }
  /** `closing` lasts until the sheet has slid away. */
  | { phase: 'open' | 'closing'; anchor: UserBoard; question: SwitcherQuestion | null };

const CLOSED = { phase: 'closed', anchor: null, question: null } as const;
let current: HomeBoardSwitcherState = CLOSED as HomeBoardSwitcherState;
/** Opened again on its way out. The end of that first close is not the end of this sheet. */
let isReopened = false;
const listeners = new Set<() => void>();

function set(next: HomeBoardSwitcherState): void {
  isReopened = next.phase === 'open' && (isReopened || current.phase === 'closing');
  current = next;
  for (const listener of listeners) {
    listener();
  }
}

/** `anchor` is the board the sheet opens on. Its gym is the first row, also while a pick closes the sheet. */
export function openHomeBoardSwitcher(anchor: UserBoard, question: SwitcherQuestion | null = null): void {
  set({ phase: 'open', anchor, question });
}

export function closeHomeBoardSwitcher(): void {
  if (current.phase === 'open') {
    set({ ...current, phase: 'closing' });
  }
}

/**
 * The sheet is off screen. False when it was opened again on its way out, so it stays. Otherwise an open sheet was
 * closed from outside (`dismissAllAndWait`, for a page that opens over the app), which says so only after this.
 */
export function settleHomeBoardSwitcher(): boolean {
  if (isReopened) {
    isReopened = false;
    return false;
  }
  resetHomeBoardSwitcher();
  return true;
}

/** The sheet is gone, or its screen with it. */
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
