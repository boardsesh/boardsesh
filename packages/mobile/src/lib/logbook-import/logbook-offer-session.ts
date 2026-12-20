// The "bring your logbook" page's memory of this launch. Process memory only:
// a new launch starts clean, and the server's SHOWN record is what keeps the
// page from coming back on later launches and other installs.
//
// It also publishes the launch gate's verdict, per account, so the MoonBoard
// invite can wait for it: for a MoonBoard climber the page replaces the invite,
// and for anyone else one prompt per launch means the invite steps aside.
import { useSyncExternalStore } from 'react';
import type { LogbookImportOffer } from '@boardsesh/graphql/operations';

/**
 * `off`: the flag is off, so the invite runs as it always has.
 * `pending`: the gate has not decided this launch yet.
 * `shown`: the page opened this launch.
 * `none`: the page will not open this launch.
 */
export type LogbookOfferLaunchVerdict = 'off' | 'pending' | 'shown' | 'none';

let pageOpenedThisLaunch = false;
let stashedOffer: LogbookImportOffer | null = null;
let firstBoardOfferStashed = false;
let shownRecordedThisLaunch = false;
let verdict: { userId: string; settled: 'shown' | 'none' } | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

/** Called just before the page opens, from the launch gate or the first-board path. */
export function noteLogbookOfferOpened(): void {
  pageOpenedThisLaunch = true;
}

export function wasLogbookOfferOpenedThisLaunch(): boolean {
  return pageOpenedThisLaunch;
}

/**
 * The offer the opener read, kept for the page so it never asks twice (a
 * second read after SHOWN answers null and would close the page mid-view).
 */
export function stashLogbookOffer(offer: LogbookImportOffer | null): void {
  stashedOffer = offer;
}

export function stashedLogbookOffer(): LogbookImportOffer | null {
  return stashedOffer;
}

/**
 * Before a new account's first pick there is no brand, so no offer object:
 * only that the server has one. The launch gate keeps it for the "Which app
 * did you log on?" page, which clears it when the climber answers.
 */
export function stashFirstBoardLogbookOffer(offered: boolean): void {
  firstBoardOfferStashed = offered;
}

export function hasStashedFirstBoardLogbookOffer(): boolean {
  return firstBoardOfferStashed;
}

/** True the first time only: the page sends SHOWN once per launch, however often it re-renders or remounts. */
export function claimLogbookOfferShownRecord(): boolean {
  if (shownRecordedThisLaunch) {
    return false;
  }
  shownRecordedThisLaunch = true;
  return true;
}

/** The launch gate's last word for this account. */
export function settleLogbookOfferVerdict(userId: string, settled: 'shown' | 'none'): void {
  verdict = { userId, settled };
  emit();
}

export function logbookOfferVerdictFor(userId: string | undefined, enabled: boolean): LogbookOfferLaunchVerdict {
  if (!enabled) {
    return 'off';
  }
  if (userId === undefined || verdict === null || verdict.userId !== userId) {
    return 'pending';
  }
  return verdict.settled;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The verdict for this account, re-rendering when the gate settles it. */
export function useLogbookOfferVerdict(userId: string | undefined, enabled: boolean): LogbookOfferLaunchVerdict {
  return useSyncExternalStore(
    subscribe,
    () => logbookOfferVerdictFor(userId, enabled),
    () => logbookOfferVerdictFor(userId, enabled),
  );
}

/** Test seam: a cold start. */
export function resetLogbookOfferSessionForTests(): void {
  pageOpenedThisLaunch = false;
  stashedOffer = null;
  firstBoardOfferStashed = false;
  shownRecordedThisLaunch = false;
  verdict = null;
  listeners.clear();
}
