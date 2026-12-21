import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { CompWallGate } from '../../components/play-drawer/wall-control-comp';
import { requestCompSheet } from './comp-sheet-store';

// Whether a comp holds a board for this viewer right now (epic #8916, slice 7).
// One rule (`resolveCompWallGate`), worked out once per board by
// `CompBoardHoldRuntime` at the app root and read here by every path that
// lights or takes a board: the wall button, every bulb, Put on {board}, the
// swipe to drive, creating a climb, the lock screen's reconnect and the wall
// display. A path the comp holds opens the Comp sheet instead of lighting.
//
// The runtime always works out the active board; a caller that aims somewhere
// else (the wall button on a crewmate's board at the same gym) asks for its
// board with `useCompBoardHold(boardUuid)` and the runtime adds a watcher.
// With no runtime mounted (the flag off, a test), nothing is ever held.

/**
 * One board's answer. `settled` is false while what decides it is still
 * loading. `fresh` is true while the snapshot behind it is one the runtime's
 * own stream received since it last (re)subscribed: a copy from before a
 * dropped socket may be hours old.
 */
export type CompBoardHoldEntry = { gate: CompWallGate | null; settled: boolean; fresh: boolean };

/** How long Put on {board} waits for the board it moved to before it connects anyway. */
export const COMP_BOARD_HOLD_WAIT_MS = 3000;

const NO_BOARDS: readonly string[] = Object.freeze([]);

let flagEnabled = false;
let activeBoardUuid: string | null = null;
const entries = new Map<string, CompBoardHoldEntry>();
const interest = new Map<string, number>();
let watchedBoards: readonly string[] = NO_BOARDS;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function recomputeWatchedBoards(): void {
  const next = new Set<string>();
  if (flagEnabled && activeBoardUuid !== null) {
    next.add(activeBoardUuid);
  }
  if (flagEnabled) {
    for (const boardUuid of interest.keys()) {
      next.add(boardUuid);
    }
  }
  const same = next.size === watchedBoards.length && watchedBoards.every((boardUuid) => next.has(boardUuid));
  if (!same) {
    watchedBoards = next.size === 0 ? NO_BOARDS : Object.freeze([...next]);
  }
}

function sameGate(left: CompWallGate | null, right: CompWallGate | null): boolean {
  if (left === null || right === null) {
    return left === right;
  }
  return left.compUuid === right.compUuid && left.boardUuid === right.boardUuid && left.gymUuid === right.gymUuid;
}

/** Runtime only: the `gym-comps` flag and the active board, so the right boards are watched. */
export function setCompBoardHoldContext(next: { flagEnabled: boolean; activeBoardUuid: string | null }): void {
  if (next.flagEnabled === flagEnabled && next.activeBoardUuid === activeBoardUuid) {
    return;
  }
  flagEnabled = next.flagEnabled;
  activeBoardUuid = next.activeBoardUuid;
  if (!flagEnabled) {
    entries.clear();
  }
  recomputeWatchedBoards();
  notify();
}

/** Runtime only: one board's answer. Keeps the stored object when nothing changed, so readers don't re-render. */
export function publishCompBoardHold(boardUuid: string, entry: CompBoardHoldEntry): void {
  const current = entries.get(boardUuid);
  if (
    current &&
    current.settled === entry.settled &&
    current.fresh === entry.fresh &&
    sameGate(current.gate, entry.gate)
  ) {
    return;
  }
  entries.set(boardUuid, entry);
  notify();
}

/** Runtime only: a watcher stopped. */
export function clearCompBoardHold(boardUuid: string): void {
  if (entries.delete(boardUuid)) {
    notify();
  }
}

function addInterest(boardUuid: string): () => void {
  interest.set(boardUuid, (interest.get(boardUuid) ?? 0) + 1);
  recomputeWatchedBoards();
  notify();
  return () => {
    const count = (interest.get(boardUuid) ?? 1) - 1;
    if (count <= 0) {
      interest.delete(boardUuid);
    } else {
      interest.set(boardUuid, count);
    }
    recomputeWatchedBoards();
    notify();
  };
}

function getWatchedBoards(): readonly string[] {
  return watchedBoards;
}

/** Runtime only: the boards to watch (the active one, and any a caller asked for). */
export function useWatchedCompBoards(): readonly string[] {
  return useSyncExternalStore(subscribe, getWatchedBoards, getWatchedBoards);
}

/** The comp holding `boardUuid` (the active board when omitted) for this viewer, or null. */
export function getCompBoardHold(boardUuid?: string | null): CompWallGate | null {
  const target = boardUuid === undefined ? activeBoardUuid : boardUuid;
  if (!flagEnabled || target === null) {
    return null;
  }
  return entries.get(target)?.gate ?? null;
}

/**
 * `getCompBoardHold`, kept current. A board other than the active one is
 * watched while this is mounted.
 */
export function useCompBoardHold(boardUuid?: string | null): CompWallGate | null {
  const target = boardUuid === undefined ? null : boardUuid;
  useEffect(() => (target === null ? undefined : addInterest(target)), [target]);
  const read = useCallback(() => getCompBoardHold(boardUuid), [boardUuid]);
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * The comp whose hold should take a link away from this phone on `boardUuid`,
 * or null. Stricter than `getCompBoardHold`, because letting go of a link
 * interrupts a climber mid-session: only a settled answer resting on a fresh
 * snapshot counts. Never the active board by default: the caller names the
 * board the link belongs to.
 */
export function getCompBoardRelease(boardUuid: string | null): CompWallGate | null {
  if (!flagEnabled || boardUuid === null) {
    return null;
  }
  const entry = entries.get(boardUuid);
  return entry?.settled && entry.fresh ? entry.gate : null;
}

/** `getCompBoardRelease`, kept current. Watches nothing: the board must already be watched. */
export function useCompBoardRelease(boardUuid: string | null): CompWallGate | null {
  const read = useCallback(() => getCompBoardRelease(boardUuid), [boardUuid]);
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * The guard every lighting path runs first: when a comp holds the board (the
 * active board when omitted), opens the Comp sheet and returns true, and the
 * caller lights nothing.
 */
export function holdBoardForComp(boardUuid?: string | null): boolean {
  if (getCompBoardHold(boardUuid) === null) {
    return false;
  }
  requestCompSheet();
  return true;
}

/**
 * The board's answer once it has settled, for a path that has just moved to a
 * board (Put on {board}) and must not connect before the rule has read it.
 * Gives up after `timeoutMs` with whatever it knows, which fails open: the
 * runtime still lets go of a link the comp holds once its answer lands.
 */
export function waitForCompBoardHold(
  boardUuid: string,
  timeoutMs: number = COMP_BOARD_HOLD_WAIT_MS,
): Promise<CompWallGate | null> {
  const ready = () => !flagEnabled || entries.get(boardUuid)?.settled === true;
  if (ready()) {
    return Promise.resolve(getCompBoardHold(boardUuid));
  }
  return new Promise((resolve) => {
    const release = addInterest(boardUuid);
    let unsubscribe: () => void = () => {};
    let done = false;
    const finish = () => {
      if (done) {
        return;
      }
      done = true;
      clearTimeout(timer);
      unsubscribe();
      release();
      resolve(getCompBoardHold(boardUuid));
    };
    const timer = setTimeout(finish, timeoutMs);
    unsubscribe = subscribe(() => {
      if (ready()) {
        finish();
      }
    });
  });
}

/** `holdBoardForComp` for a board just moved to: waits for its answer first. */
export async function holdBoardForCompOnArrival(boardUuid: string): Promise<boolean> {
  const gate = await waitForCompBoardHold(boardUuid);
  if (gate === null) {
    return false;
  }
  requestCompSheet();
  return true;
}

/** For tests. */
export function resetCompBoardHoldStore(): void {
  flagEnabled = false;
  activeBoardUuid = null;
  entries.clear();
  interest.clear();
  watchedBoards = NO_BOARDS;
  notify();
}
