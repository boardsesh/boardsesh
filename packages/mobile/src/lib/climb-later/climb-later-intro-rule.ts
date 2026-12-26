// Who is told that favorites are now Climb later, and when (#6002). Pure: the
// gate gathers the answers and `climb-later-intro-state.ts` keeps who is done.

import type { ClimbLaterStatus } from '@boardsesh/climb-actions';
import type { LogbookOfferLaunchVerdict } from '../logbook-import/logbook-offer-session';

/**
 * Accounts made before this had favorites under that name, and are told. Later
 * ones never are. Compared with the account's own date, server time with server
 * time. It has to be the day the change reaches the stores, so release day moves
 * it: docs/operations/mobile-store-release.md, "Climb later introduction date".
 */
export const CLIMB_LATER_INTRO_ACCOUNTS_BEFORE = '2026-12-27T00:00:00.000Z';

/** `undefined`: the account's date is not known, so there is nothing to say yet. */
export function isClimbLaterIntroAccount(accountCreatedAt: string | undefined): boolean | undefined {
  const createdAt = Date.parse(accountCreatedAt ?? '');
  return Number.isNaN(createdAt) ? undefined : createdAt < Date.parse(CLIMB_LATER_INTRO_ACCOUNTS_BEFORE);
}

export type ClimbLaterIntroTurnInput = {
  /** The launch is over: signed in, flags in, the privacy question answered, the last queue back. */
  ready: boolean;
  /** A link or a notification opened the app; `undefined` while that is read. */
  openedForSomething: boolean | undefined;
  /** This launch has brought another prompt, the first-board picker included, or a link since it started. */
  otherPromptShown: boolean;
  /** "Bring your logbook" goes first. */
  logbookOffer: LogbookOfferLaunchVerdict;
  offline: boolean;
  /** A tab is on screen and nothing is over it, beside it or going on. */
  quiet: boolean;
  /** `unsupported`: a server without Climb later has no list to show. */
  listStatus: ClimbLaterStatus;
  /** Whether the number would still stand a moment later (`isClimbLaterCountSettled`). */
  countSettled: boolean;
  /** How many climbs the list holds on this phone now. */
  climbs: number;
  /** The list has had its time to load and settle: open without the number. */
  waitedForList: boolean;
};

/**
 * `wait`: ask again later. `none`: something else has this launch. `give-up`:
 * nothing else has it, but there is nothing sure to say, so stop asking until the
 * next one.
 */
export type ClimbLaterIntroTurn = 'wait' | 'none' | 'give-up' | 'show';

export function decideClimbLaterIntroTurn(input: ClimbLaterIntroTurnInput): ClimbLaterIntroTurn {
  if (input.otherPromptShown || input.logbookOffer === 'shown' || input.openedForSomething) {
    return 'none';
  }
  if (input.listStatus === 'unsupported') {
    return 'none';
  }
  if (!input.ready || input.openedForSomething === undefined) {
    return 'wait';
  }
  // With no signal the offer never comes to a verdict, and never opens either.
  if (input.logbookOffer === 'pending' && !input.offline) {
    return 'wait';
  }
  if (!input.quiet) {
    return 'wait';
  }
  if ((input.listStatus === 'loading' || !input.countSettled) && !input.waitedForList) {
    return 'wait';
  }
  // Their favorites may all be on another phone. The sheet for a climber without
  // any would not tell them where those went, and it only comes once.
  if (input.listStatus === 'ready' && input.climbs === 0 && !input.countSettled) {
    return 'give-up';
  }
  return 'show';
}

/**
 * What the sheet can say about the climber's own list. `counted` is never zero, and
 * it and `none` are only for a list that will not change by itself.
 */
export type ClimbLaterIntroContent = { kind: 'counted'; climbs: number } | { kind: 'unknown' } | { kind: 'none' };

export function climbLaterIntroContent(
  listStatus: ClimbLaterStatus,
  climbs: number,
  countSettled: boolean,
): ClimbLaterIntroContent {
  if (listStatus !== 'ready' || !countSettled) {
    return { kind: 'unknown' };
  }
  return climbs > 0 ? { kind: 'counted', climbs } : { kind: 'none' };
}

/** The tabs a prompt may come up on: their first page. Not Record, where a session or a workout is being put together. */
export function isQuietTab(segments: readonly string[]): boolean {
  return segments[0] === '(tabs)' && segments.length <= 2 && segments[1] !== 'record';
}
