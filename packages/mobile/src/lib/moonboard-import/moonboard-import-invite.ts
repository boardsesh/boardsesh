// The once-only "Bring your MoonBoard logbook, favorites and lists over" invite: who sees it, and
// the record that they have.
//
// Once only means once per account on this install, kept in the synchronous
// settings store (`moonboardImportInviteSeenBy`) and written BEFORE the invite
// opens, so a dismissal, a link or a force-quit mid-invite all count. The
// server's status covers the other installs: an account that has linked, or
// asked for an import anywhere, is never invited again.

import { getSetting, setSetting } from '../../settings';
import type { LogbookOfferLaunchVerdict } from '../logbook-import/logbook-offer-session';
import type { MoonBoardImportStatus } from './moonboard-import-api';

/** How many accounts the record remembers. A shared install rarely has more than two. */
export const MOONBOARD_IMPORT_INVITE_SEEN_LIMIT = 20;

export type MoonBoardImportInviteInput = {
  /** Launch settled, flags resolved and the consent answer in. */
  ready: boolean;
  /** `moonboard-logbook-import` is on for this climber. */
  enabled: boolean;
  signedIn: boolean;
  /** The signed-in account; `undefined` while the profile loads. */
  userId: string | undefined;
  activeBoardIsMoonboard: boolean;
  /** This account has been shown the invite on this install. */
  seen: boolean;
  /** The Climbs tab (or any tab) is the top screen, so nothing else is open. */
  onTabs: boolean;
  /** The app opened through a link, so the climber came for something else. */
  launchedByDeepLink: boolean;
  /**
   * This launch showed the first-board picker ("Where do you climb?"): a new
   * account that just picked a MoonBoard there is still finding its feet.
   */
  firstBoardPickerShown: boolean;
  /** The first-run walkthrough is done; `undefined` while it is read. */
  onboardingSeen: boolean | undefined;
  /** `undefined` while it is read; `null` when it could not be read. */
  status: MoonBoardImportStatus | null | undefined;
  /**
   * The "bring your logbook" page's verdict this launch. It goes first: for a
   * MoonBoard climber it offers the same copy, and one prompt per launch.
   */
  logbookOffer: LogbookOfferLaunchVerdict;
};

/**
 * `wait`: not now, ask again when something changes.
 * `none`: not this launch.
 * `already-acted`: the account linked or asked for an import already; record
 *   it as seen without showing anything.
 * `show`: record it as seen, then open the invite.
 */
export type MoonBoardImportInviteDecision = 'wait' | 'none' | 'already-acted' | 'show';

export function decideMoonBoardImportInvite(input: MoonBoardImportInviteInput): MoonBoardImportInviteDecision {
  // Linking needs a Boardsesh account, so a signed-out climber is never asked.
  if (!input.enabled || !input.signedIn) {
    return 'wait';
  }
  if (!input.ready || input.userId === undefined) {
    return 'wait';
  }
  if (input.seen) {
    return 'none';
  }
  // The climber can switch to a MoonBoard later in this launch.
  if (!input.activeBoardIsMoonboard) {
    return 'wait';
  }
  if (input.logbookOffer === 'pending') {
    return 'wait';
  }
  if (input.logbookOffer === 'shown') {
    return 'none';
  }
  // Another prompt, the board picker or a deep link is on top: try again once
  // the climber is back on the tabs.
  if (!input.onTabs) {
    return 'wait';
  }
  if (input.launchedByDeepLink) {
    return 'none';
  }
  // The walkthrough and the first-board picker win a first launch; the invite
  // waits for the next one.
  if (input.firstBoardPickerShown) {
    return 'none';
  }
  if (input.onboardingSeen === undefined) {
    return 'wait';
  }
  if (!input.onboardingSeen) {
    return 'none';
  }
  if (input.status === undefined) {
    return 'wait';
  }
  // Fails closed: a status we cannot read (an older server, no signal) is not
  // proof the climber has nothing linked. Try again next launch.
  if (input.status === null) {
    return 'none';
  }
  // The app's flag can be on ahead of the backend's (a tester override, a
  // cohort, a partial rollout). Nothing is recorded, so the invite is still
  // owed once the backend opens.
  if (input.status.importOpen !== true) {
    return 'none';
  }
  if (input.status.linked || input.status.import !== null) {
    return 'already-acted';
  }
  return 'show';
}

/** `seenBy` with `userId` added last, without duplicates, keeping the newest entries. */
export function withMoonBoardImportInviteSeen(seenBy: readonly string[], userId: string): string[] {
  return [...seenBy.filter((seenUserId) => seenUserId !== userId), userId].slice(-MOONBOARD_IMPORT_INVITE_SEEN_LIMIT);
}

export function hasSeenMoonBoardImportInvite(seenBy: readonly string[], userId: string): boolean {
  return seenBy.includes(userId);
}

/** Record the invite as seen for this account. Written before the invite opens. */
export function markMoonBoardImportInviteSeen(userId: string): void {
  const stored = getSetting('moonboardImportInviteSeenBy');
  setSetting('moonboardImportInviteSeenBy', withMoonBoardImportInviteSeen(Array.isArray(stored) ? stored : [], userId));
}
